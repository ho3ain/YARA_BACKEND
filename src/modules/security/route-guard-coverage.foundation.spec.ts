/**
 * OPS-016 — Route-coverage guard ("no unguarded operation").
 *
 * Roadmap: `RolesGuard` treats a missing `@Roles` as allow; today that silence
 * is invisible until production answers 403-less. This foundation spec scans
 * the REAL Nest module graph (the actual `AppModule`, via `@nestjs/testing`)
 * and asserts that every operation route carries an auth boundary:
 *
 *   1. every route has `@Roles`/`@Permissions` metadata or an auth guard, or
 *      sits on the explicit allowlist below — each allowlist entry carries an
 *      in-file reason (a silent allowlist entry fails this spec);
 *   2. permission namespaces (`admin`, `support`, `pharmacy`, `doctor`,
 *      `content/admin`) demand `@Permissions` — ROLE IS NOT ENOUGH there
 *      (OPS-011 arch rule); legacy role-gated surfaces must be allowlisted
 *      with a named owner and the step that will retire them;
 *   3. every `@Roles` value normalizes through `normalizeUserRole` (no string
 *      drift — the roadmap found literal-vs-enum divergence across
 *      controllers; at runtime only normalized names are legal);
 *   4. the allowlists are ALIVE: every entry matches at least one scanned
 *      route (no stale entries) and the scan itself saw a sane route count
 *      (a broken scan must fail loudly, not pass vacuously).
 *
 * The DataSource and the notification queue are stubbed: this spec is about
 * ROUTE METADATA, not data — nothing here touches Postgres or Redis.
 */
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { DataSource } from 'typeorm';

import { AppModule } from '../../app.module';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { normalizeUserRole } from '../auth/enums/user-role.enum';
import { NOTIFICATION_QUEUE } from '../notification/queues/notification.queue';

/** Guards that establish WHO the caller is (directly or composed). */
const AUTH_GUARDS = new Set([
  'JwtAccessGuard',
  'JwtAuthGuard',
  'JwtRefreshGuard',
  'InstallOrJwtGuard', // device-install OR JWT — both establish identity
  'HealthDataConsentGuard', // composes the JWT chain with the consent check
]);

/** Route prefixes that are public BY CONTRACT (each with its reason). */
const PUBLIC_ROUTE_ALLOWLIST: Array<{
  method: 'GET' | 'POST' | 'ANY';
  pathPrefix: string;
  reason: string;
}> = [
  {
    method: 'GET',
    pathPrefix: '/professionals',
    reason:
      'Explicitly opted-in, currently verified/active public presentations and sanitized images only; drafts/owner edits remain JWT + role + live permission gated, and global throttling applies',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/login',
    reason:
      'Obtaining the access token IS the authentication act; credential checks + lockout live in AuthService',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/panel/login',
    reason:
      'Panel credential exchange is public only until the server validates the password and the current staff role; mobile-only roles are denied before any token or session is issued',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/refresh',
    reason:
      'Refresh-token rotation is its own credential check (signed refresh cookie/token, revocation-aware)',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/phone/request-otp',
    reason:
      'OTP delivery must be reachable pre-auth; abuse bounded by the global ThrottlerGuard + OTP TTL/single-use',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/phone/verify-otp',
    reason:
      'OTP verification is the second half of the same pre-auth exchange; single-use code + throttling bound it',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/register/patient',
    reason:
      'Self-registration is how end-user accounts are born (admin/users deliberately refuses patient/caregiver roles)',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/register/pharmacist',
    reason:
      'Self-registration for professional accounts; the resulting account is unverified until the OPS-014 workflow approves it',
  },
  {
    method: 'GET',
    pathPrefix: '/public/providers',
    reason:
      'Explicit opt-in public projection: no-store, allowlisted fields, current canonical eligibility rechecked, and no private evidence/review/contact fields',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/register/provider',
    reason:
      'PANEL professional self-registration creates one canonical account plus attributed panel channel; no verification, permission or clinical authority is granted',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/logout',
    reason:
      'Logout is deliberately reachable with a dead/expired token: clearing an already-unusable session must never fail client-side; it grants no information',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/device/register',
    reason:
      'Install-principal claim for a fresh app install (pre-account identity); rate-limited per-IP and keyed by a client-generated secret — /auth/device/link (the account attach) IS JWT-guarded',
  },
  {
    method: 'POST',
    pathPrefix: '/auth/password/reset',
    reason:
      'Completing a password reset is pre-auth: the single-use SHA-256 token is the credential. Throttled. The raw token is never stored or returned.',
  },
  {
    method: 'GET',
    pathPrefix: '/health',
    reason:
      'Public health probe / liveness check for orchestrator and monitoring tools',
  },
  {
    method: 'ANY',
    pathPrefix: '/community',
    reason:
      'Public community discovery, feed reads, and content assistant endpoints',
  },
  {
    method: 'ANY',
    pathPrefix: '/api/v1/for-you',
    reason:
      'Public recommendation and personalized feed endpoints',
  },
];

/**
 * Legacy surfaces inside permission namespaces that are still ROLE-gated
 * only. Each entry names the owner and the step that retires the entry —
 * the roadmap's "temporary allowlist with owner/date" escape hatch. An
 * entry without a retirement note fails review.
 */
const PERMISSION_NAMESPACE_ALLOWLIST: Array<{
  pathPrefix: string;
  reason: string;
  owner: string;
  retiresWith: string;
}> = [
  {
    pathPrefix: '/support/tickets',
    reason:
      'OPS-041/043: ticket detail/messages/list/create are DUAL AUDIENCE (support staff via support.ticket.* permissions — live-checked + deny-audited INSIDE the services — + the ticket OWN customer by relationship); route-level staff @Permissions would block legitimate customers — the gate is the centralized SupportAccessPolicy (org isolation + ownership + live permission re-check, deny-audited). Staff-ONLY support surfaces (status/priority/category/assignee mutations) still declare explicit @Permissions.',
    owner: 'OPS-041 support domain',
    retiresWith:
      'only if support splits customer/self-service surfaces from staff surfaces (not in the V1 roadmap)',
  },
  {
    pathPrefix: '/admin/notifications',
    reason:
      'Pre-OPS-011 content-era admin surface, gated @Roles(admin) class-wide; no sensitive mutation beyond broadcast templates',
    owner: 'backend core',
    retiresWith: 'OPS-100 (notifications glue) — migrate to a named permission',
  },
  {
    pathPrefix: '/content/admin',
    reason:
      'Content-platform admin (Phase-0 era backend, complete): every route is class-wide @Roles(UserRole.ADMIN) behind JwtAccessGuard+RolesGuard; named permissions arrive with the content steps',
    owner: 'backend core',
    retiresWith:
      'OPS-090…092 (content platform) — migrate to named permissions',
  },
  {
    pathPrefix: '/admin/reminders',
    reason:
      'Pre-OPS-011 admin reminder controls, gated @Roles(admin) class-wide; read/ops controls only',
    owner: 'backend core',
    retiresWith: 'OPS-030 (admin foundation) — migrate to a named permission',
  },
  {
    pathPrefix: '/doctor/profile',
    reason:
      'Identity-scoped profile surface: object-level self-or-users.manage check inside the service (OPS-013 contract), @Roles(doctor) + admin branch',
    owner: 'backend core',
    retiresWith: 'stays role+object gated by contract (OPS-013)',
  },
  {
    pathPrefix: '/pharmacy',
    reason:
      'Pharmacy workspace reads/writes are membership-derived (OPS-012): the service scopes every query to the caller organization — cross-org 403 proven by the OPS-012 e2e; per-route permissions arrive with the Phase-7 workspace steps',
    owner: 'backend core',
    retiresWith: 'OPS-070…072 (pharmacy workspace) — named permissions',
  },
  {
    pathPrefix: '/pharmacist',
    reason:
      'Pharmacist surfaces scope by organization membership (OPS-012 rewrite of refill/prescription scoping); the role gates entry, the membership scopes the rows — cross-org 403 proven by e2e',
    owner: 'backend core',
    retiresWith: 'OPS-070…072 (pharmacy workspace) — named permissions',
  },
];

/** A deep, call-safe stub: any property is another stub, any call returns one. */
function flexibleStub(): unknown {
  const fn = function stub() {
    return flexibleStub();
  };
  return new Proxy(fn, {
    get(target, prop) {
      if (
        prop === 'then' ||
        prop === Symbol.toPrimitive ||
        prop === 'constructor'
      ) {
        return undefined; // never a thenable, never coerced
      }
      if (prop === Symbol.iterator) {
        return function* () {
          /* empty */
        };
      }
      if (prop === 'length' || prop === 'name') {
        return 0;
      }
      void target;
      return flexibleStub();
    },
    apply() {
      return flexibleStub();
    },
    construct() {
      return flexibleStub() as object;
    },
  });
}

interface ScannedRoute {
  controller: string;
  handler: string;
  method: string;
  path: string;
  roles?: unknown[];
  permissions?: unknown[];
  guards: string[];
}

function joinPath(base: unknown, sub: unknown): string {
  const b = typeof base === 'string' ? base : '';
  const s = typeof sub === 'string' ? sub : '';
  const raw = `/${b}/${s}`;
  const cleaned = raw.replace(/\/+/g, '/').replace(/\/$/, '');
  return cleaned === '' ? '/' : cleaned;
}

function methodToString(method: unknown): string {
  const numeric = typeof method === 'number' ? method : Number(method);
  const name = RequestMethod[numeric];
  if (typeof name === 'string') return name;
  if (typeof method === 'string') return method;
  return typeof method === 'number' ? `METHOD_${method}` : 'UNKNOWN';
}

describe('Route-coverage guard (OPS-016) — no unguarded operation', () => {
  let moduleRef: TestingModule;
  let routes: ScannedRoute[];

  beforeAll(async () => {
    // Route metadata only: no Postgres, no Redis, no queue connection. The
    // crypto service validates its key at construction, so a throwaway
    // 64-hex key is provided for the graph to instantiate.
    delete process.env.REDIS_HOST;
    process.env.DB_SYNCHRONIZE = 'false';
    process.env.MEDICAL_DATA_KEY =
      process.env.MEDICAL_DATA_KEY ?? 'a'.repeat(64);
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ?? 'route-coverage-spec-access-secret';
    process.env.JWT_REFRESH_SECRET =
      process.env.JWT_REFRESH_SECRET ?? 'route-coverage-spec-refresh-secret';

    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue({
        isInitialized: () => true,
        initialize: () => Promise.resolve(undefined),
        destroy: () => Promise.resolve(undefined),
        getRepository: () => flexibleStub(),
        entityMetadatas: [],
        options: {},
      })
      .overrideProvider(getQueueToken(NOTIFICATION_QUEUE))
      .useValue({
        add: () => Promise.resolve({}),
        process: () => undefined,
        close: () => Promise.resolve(undefined),
      })
      .compile();

    const modulesContainer = moduleRef.get(ModulesContainer, { strict: false });
    const scanner = new MetadataScanner();
    routes = [];

    for (const module of modulesContainer.values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype;
        if (!metatype) continue;

        const basePath: unknown = Reflect.getMetadata(PATH_METADATA, metatype);
        const classRoles = Reflect.getMetadata(ROLES_KEY, metatype) as
          unknown[] | undefined;
        const classPermissions = Reflect.getMetadata(
          PERMISSIONS_KEY,
          metatype,
        ) as unknown[] | undefined;
        const classGuardMetadata: unknown =
          Reflect.getMetadata(GUARDS_METADATA, metatype) ?? [];
        const classGuards: Array<{ name?: string }> = Array.isArray(
          classGuardMetadata,
        )
          ? (classGuardMetadata as Array<{ name?: string }>)
          : [];

        const prototype = metatype.prototype as Record<string, unknown>;
        for (const key of scanner.getAllFilteredMethodNames(prototype)) {
          const handler = prototype[key] as object;
          const requestMethod: unknown = Reflect.getMetadata(
            METHOD_METADATA,
            handler,
          );
          if (requestMethod === undefined) continue;

          const handlerGuardMetadata: unknown =
            Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
          const handlerGuards: Array<{ name?: string }> = Array.isArray(
            handlerGuardMetadata,
          )
            ? (handlerGuardMetadata as Array<{ name?: string }>)
            : [];
          routes.push({
            controller: metatype.name,
            handler: String(key),
            method: methodToString(requestMethod),
            path: joinPath(
              basePath,
              Reflect.getMetadata(PATH_METADATA, handler),
            ),
            roles:
              (Reflect.getMetadata(ROLES_KEY, handler) as
                unknown[] | undefined) ?? classRoles,
            permissions:
              (Reflect.getMetadata(PERMISSIONS_KEY, handler) as
                unknown[] | undefined) ?? classPermissions,
            guards: [...handlerGuards, ...classGuards].map((g) =>
              typeof g?.name === 'string' ? g.name : 'UNKNOWN_GUARD',
            ),
          });
        }
      }
    }
  }, 120_000);

  const matches = (
    route: ScannedRoute,
    entry: { method?: string; pathPrefix: string },
  ): boolean =>
    (entry.method === undefined ||
      entry.method === 'ANY' ||
      entry.method === route.method) &&
    (route.path === entry.pathPrefix ||
      route.path.startsWith(`${entry.pathPrefix}/`));

  const findAllowlistEntry = (route: ScannedRoute) =>
    PUBLIC_ROUTE_ALLOWLIST.find((entry) => matches(route, entry));

  it('scanned the real router (sanity: a broken scan must fail loudly)', () => {
    expect(routes.length).toBeGreaterThan(100);
    const controllers = new Set(routes.map((r) => r.controller));
    expect(controllers.size).toBeGreaterThan(40);
  });

  it('every operation route carries an auth boundary or an explicit allowlist reason', () => {
    const offenders = routes.filter((route) => {
      const hasRoleMetadata =
        Array.isArray(route.roles) && route.roles.length > 0;
      const hasPermissionMetadata =
        Array.isArray(route.permissions) && route.permissions.length > 0;
      const hasAuthGuard = route.guards.some((g) => AUTH_GUARDS.has(g));
      return (
        !hasRoleMetadata &&
        !hasPermissionMetadata &&
        !hasAuthGuard &&
        !findAllowlistEntry(route)
      );
    });

    expect(
      offenders.map(
        (r) => `${r.method} ${r.path} (${r.controller}.${r.handler})`,
      ),
    ).toEqual([]);
  });

  it('permission namespaces demand @Permissions — role is not enough (OPS-011 arch rule)', () => {
    const inNamespace = (path: string): boolean => {
      const segments = path.split('/').filter(Boolean);
      if (segments.length === 0) return false;
      if (['admin', 'support', 'pharmacy', 'doctor'].includes(segments[0])) {
        return true;
      }
      return segments[0] === 'content' && segments[1] === 'admin';
    };

    const offenders = routes.filter((route) => {
      if (!inNamespace(route.path)) return false;
      const hasPermissions =
        Array.isArray(route.permissions) && route.permissions.length > 0;
      if (hasPermissions) return false;
      return !PERMISSION_NAMESPACE_ALLOWLIST.some((entry) =>
        matches(route, { method: 'ANY', pathPrefix: entry.pathPrefix }),
      );
    });

    expect(
      offenders.map(
        (r) => `${r.method} ${r.path} (${r.controller}.${r.handler})`,
      ),
    ).toEqual([]);
  });

  it('every @Roles value normalizes through the UserRole enum (no literal drift)', () => {
    const invalid: string[] = [];
    for (const route of routes) {
      for (const role of route.roles ?? []) {
        if (typeof role !== 'string' || normalizeUserRole(role) === null) {
          invalid.push(`${route.method} ${route.path} → ${String(role)}`);
        }
      }
    }
    expect(invalid).toEqual([]);
  });

  it('the allowlists are alive: every entry matches a real route and carries a reason', () => {
    const stalePublic = PUBLIC_ROUTE_ALLOWLIST.filter(
      (entry) => !routes.some((route) => matches(route, entry)),
    );
    expect(
      stalePublic.map(
        (e) => `${e.method} ${e.pathPrefix} (stale public entry)`,
      ),
    ).toEqual([]);

    const staleNamespace = PERMISSION_NAMESPACE_ALLOWLIST.filter(
      (entry) => !routes.some((route) => matches(route, entry)),
    );
    expect(
      staleNamespace.map((e) => `${e.pathPrefix} (stale namespace entry)`),
    ).toEqual([]);

    const unreasoned = [
      ...PUBLIC_ROUTE_ALLOWLIST.map(
        (e) => `public:${e.pathPrefix}:${e.reason}`,
      ),
      ...PERMISSION_NAMESPACE_ALLOWLIST.map(
        (e) =>
          `namespace:${e.pathPrefix}:${e.reason}:${e.owner}:${e.retiresWith}`,
      ),
    ].filter((line) => line.split(':').slice(2).join(':').trim().length < 20);
    expect(unreasoned).toEqual([]);
  });
});
