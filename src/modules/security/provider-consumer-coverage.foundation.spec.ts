/** F-001/F-002/F-003/F-022 consumer inventory guards.
 * Reads the REAL Nest application metadata and source tree. A new professional
 * capability route or case-scoped sidepath without the canonical authority /
 * live consent guards fails the suite before it can ship. */
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getQueueToken } from '@nestjs/bull';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { randomBytes } from 'node:crypto';

import { AppModule } from '../../app.module';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { NOTIFICATION_QUEUE } from '../notification/queues/notification.queue';

const methodToString = (value: unknown): string => {
  const name = RequestMethod[Number(value)];
  if (typeof name === 'string') return name;
  if (typeof value === 'string') return value;
  return 'UNKNOWN';
};
const clean = (value: unknown): string => {
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number'
        ? String(value)
        : '';
  return `/${raw.replace(/^\/+|\/+$/g, '')}`;
};
const joinPath = (base: unknown, sub: unknown): string =>
  `${clean(base)}/${clean(sub)}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const asStrings = (value: unknown): string[] =>
  asArray(value).filter((v): v is string => typeof v === 'string');

const PROFESSIONAL_CAPABILITY_PREFIX = [
  /^\/doctor\/patients(?:\/|$)/,
  /^\/consultation-lifecycle\/provider(?:\/|$)/,
  /^\/consultation-commerce\/provider(?:\/|$)/,
  /^\/pharmacist-services(?:\/|$)/,
  /^\/pharmacist\/(?!profile(?:\/|$))/,
  /^\/pharmacy\/(?!me$)/,
  /^\/medication\/catalog(?:\/|$)/,
  /^\/medication\/pharmacy(?:\/|$)/,
  /^\/medication\/stats$/,
  /^\/professionals\/me(?:\/|$)/,
  /^\/provider-registration\/me(?:\/|$)/,
  /^\/provider\/catalog\/active$/,
  /^\/provider\/public-profile\/me$/,
  /^\/service-cases(?:\/|$)/,
  /^\/clinical-review(?:\/|$)/,
];
const CASE_SCOPED_PATH = [
  /^\/service-cases\/:[^/]+/,
  /^\/consultation-lifecycle\/(?:provider|patient)\/cases\/:[^/]+/,
  /^\/pharmacist-services\/cases\/:[^/]+/,
];
const SELF_OR_REFERENCE_PATH = [
  /^\/activities(?:\/|$)/,
  /^\/care-tasks(?:\/|$)/,
  /^\/conditions$/,
  /^\/measurement(?:\/|$)/,
  /^\/medication\/my(?:\/|$)/,
  /^\/medication-adherence(?:\/|$)/,
  /^\/progress(?:\/|$)/,
  /^\/service-catalog(?:\/|$)/,
  /^\/subscriptions\/plans$/,
  /^\/symptoms(?:\/|$)/,
];
const REFERENCE_READ_ONLY_PATH = [/^\/medication\/catalog(?:\/|$)/];

type ScannedRoute = {
  controller: string;
  handler: string;
  method: string;
  path: string;
  roles: string[];
  permissions: string[];
  guards: string[];
};

async function scanRoutes(): Promise<ScannedRoute[]> {
  process.env.MEDICAL_DATA_KEY ??= randomBytes(32).toString('hex');
  process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString('hex');
  process.env.JWT_REFRESH_SECRET ??= randomBytes(32).toString('hex');
  process.env.NODE_ENV = 'test';
  process.env.DB_SYNCHRONIZE = 'false';
  delete process.env.REDIS_HOST;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue({
      isInitialized: () => true,
      initialize: () => Promise.resolve(undefined),
      destroy: () => Promise.resolve(undefined),
      getRepository: () => ({}),
      entityMetadatas: [],
      options: {},
      query: () => Promise.resolve([]),
      manager: {},
    })
    .overrideProvider(getQueueToken(NOTIFICATION_QUEUE))
    .useValue({
      add: () => Promise.resolve({}),
      process: () => undefined,
      close: () => Promise.resolve(undefined),
    })
    .compile();
  try {
    const modules = moduleRef.get(ModulesContainer, { strict: false });
    const scanner = new MetadataScanner();
    const routes: ScannedRoute[] = [];
    for (const module of modules.values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype;
        if (!metatype) continue;
        const basePath: unknown = Reflect.getMetadata(PATH_METADATA, metatype);
        const classRoles = asStrings(Reflect.getMetadata(ROLES_KEY, metatype));
        const classPermissions = asStrings(
          Reflect.getMetadata(PERMISSIONS_KEY, metatype),
        );
        const classGuards = asArray(
          Reflect.getMetadata(GUARDS_METADATA, metatype),
        ).map((g) => {
          const candidate = g as { name?: unknown };
          return typeof candidate?.name === 'string'
            ? candidate.name
            : 'UNKNOWN_GUARD';
        });
        const prototype = metatype.prototype as Record<string, unknown>;
        for (const key of scanner.getAllFilteredMethodNames(prototype)) {
          const handler = prototype[key] as object;
          const requestMethod: unknown = Reflect.getMetadata(
            METHOD_METADATA,
            handler,
          );
          if (requestMethod === undefined) continue;
          const handlerPath: unknown = Reflect.getMetadata(
            PATH_METADATA,
            handler,
          );
          const handlerRoles = asStrings(
            Reflect.getMetadata(ROLES_KEY, handler),
          );
          const handlerPermissions = asStrings(
            Reflect.getMetadata(PERMISSIONS_KEY, handler),
          );
          const handlerGuards = asArray(
            Reflect.getMetadata(GUARDS_METADATA, handler),
          ).map((g) => {
            const candidate = g as { name?: unknown };
            return typeof candidate?.name === 'string'
              ? candidate.name
              : 'UNKNOWN_GUARD';
          });
          routes.push({
            controller: metatype.name,
            handler: String(key),
            method: methodToString(requestMethod),
            path: joinPath(basePath, handlerPath),
            roles: handlerRoles.length ? handlerRoles : classRoles,
            permissions: handlerPermissions.length
              ? handlerPermissions
              : classPermissions,
            guards: [...handlerGuards, ...classGuards],
          });
        }
      }
    }
    return routes;
  } finally {
    await moduleRef.close();
  }
}

function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, acc);
    else if (full.endsWith('.ts') && !full.includes('.spec.')) acc.push(full);
  }
  return acc;
}

describe('F-001/F-002 canonical consumer coverage', () => {
  let routes: ScannedRoute[];
  beforeAll(async () => {
    routes = await scanRoutes();
  });

  it('scanned a sane real router', () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(new Set(routes.map((r) => r.controller)).size).toBeGreaterThan(40);
  });

  it('every professional capability route carries the live authority guard', () => {
    const offenders = routes
      .filter((route) => {
        const professional = route.roles.some((role) =>
          ['doctor', 'pharmacist'].includes(role),
        );
        const sensitive =
          PROFESSIONAL_CAPABILITY_PREFIX.some((p) => p.test(route.path)) &&
          !SELF_OR_REFERENCE_PATH.some((p) => p.test(route.path)) &&
          !(
            route.method === 'GET' &&
            REFERENCE_READ_ONLY_PATH.some((p) => p.test(route.path))
          );
        return (
          professional &&
          sensitive &&
          !route.guards.includes('ProfessionalAuthorityGuard')
        );
      })
      .map((r) => `${r.method} ${r.path} (${r.controller}.${r.handler})`);
    expect(offenders).toEqual([]);
  });

  it('every case-scoped professional sidepath carries the live consent guard', () => {
    const offenders = routes
      .filter(
        (route) =>
          CASE_SCOPED_PATH.some((p) => p.test(route.path)) &&
          !route.guards.includes('CaseConsentGuard'),
      )
      .map((r) => `${r.method} ${r.path} (${r.controller}.${r.handler})`);
    expect(offenders).toEqual([]);
  });

  it('canonical authority and consent guards are exported from their owning modules', () => {
    const security = readFileSync(
      join(__dirname, 'security.module.ts'),
      'utf8',
    );
    const serviceCase = readFileSync(
      join(__dirname, '..', 'service-case', 'service-case.module.ts'),
      'utf8',
    );
    expect(security).toContain('ProfessionalAuthorityGuard');
    expect(serviceCase).toContain('CaseConsentGuard');
  });

  it('job and worker consumers that mention professional authority use the canonical boundary', () => {
    const src = join(__dirname, '..');
    const offenders: string[] = [];
    for (const file of sourceFiles(src)) {
      const text = readFileSync(file, 'utf8');
      const job =
        /@(?:Cron|Interval|Process|OnQueue|OnWorker)|WorkerHost|QueueProcessor/.test(
          text,
        );
      const professional =
        /provider_is_eligible|ProviderAuthorityService|currentProviderAuthorityWithin|PharmacistEligibilityService|CaseAccessPolicyService/.test(
          text,
        );
      const legacyOnly =
        /verification_status\s*=\s*'APPROVED'|accepting_cases=true/.test(
          text,
        ) && !professional;
      if (job && legacyOnly) offenders.push(relative(src, file));
    }
    expect(offenders).toEqual([]);
  });
});
