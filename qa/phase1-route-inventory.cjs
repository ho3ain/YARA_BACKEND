/* Runtime route inventory from the actual Nest AppModule. No HTTP traffic and
 * no production data. Used as the authoritative F001/F002/F003/F022 consumer
 * list; source-level job inventory is generated separately. */
const { randomBytes } = require('node:crypto');
for (const key of ['MEDICAL_DATA_KEY','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET']) process.env[key] = randomBytes(32).toString('hex');
process.env.NODE_ENV = 'test';
process.env.DB_SYNCHRONIZE = 'false';
process.env.TS_NODE_TRANSPILE_ONLY = 'true';
require('ts-node/register'); require('tsconfig-paths/register'); require('reflect-metadata');
const { RequestMethod } = require('@nestjs/common');
const { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } = require('@nestjs/common/constants');
const { MetadataScanner, ModulesContainer } = require('@nestjs/core');
const { Test } = require('@nestjs/testing');
const { DataSource } = require('typeorm');
const { getQueueToken } = require('@nestjs/bull');
const { AppModule } = require('../src/app.module');
const { ROLES_KEY } = require('../src/modules/auth/decorators/roles.decorator');
const { PERMISSIONS_KEY } = require('../src/modules/auth/decorators/permissions.decorator');
const { NOTIFICATION_QUEUE } = require('../src/modules/notification/queues/notification.queue');
const { writeFileSync } = require('node:fs');

const methodToString = (method) => {
  const name = RequestMethod[Number(method)];
  if (typeof name === 'string') return name;
  if (typeof method === 'string') return method;
  return 'UNKNOWN';
};
const clean = (value) => `/${String(value ?? '').replace(/^\/+|\/+$/g, '')}`;
const join = (base, sub) => `${clean(base)}/${clean(sub)}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
const asArray = (value) => Array.isArray(value) ? value : [];
const classify = (route) => {
  const tags = new Set();
  const path = route.path.toLowerCase();
  const codes = route.permissions.map(String);
  const roles = route.roles.map(String);
  const professional = roles.some(r => ['doctor','pharmacist'].includes(r)) || codes.some(c => c.startsWith('doctor.') || c.startsWith('pharmacist.'));
  if (professional) tags.add('F001');
  if (codes.some(c => c.startsWith('provider.'))) tags.add('F001_PROVIDER');
  if (/service-case|consultation|message|attachment|file|export|notification|queue|search|report|transition|accept|offer/.test(path) || codes.some(c => /case|consent|message|file|attachment|export|notification|queue|search|report|transition|offer/.test(c))) tags.add('F002');
  if (/accept|offer|transition|assign|claim/.test(path) || codes.some(c => /accept|offer|transition|assign/.test(c))) tags.add('F003');
  if (/patient-access|handover|doctor\/patients|care-circle|connection|patientcaregiver|patient_caregiver/.test(path)) tags.add('F022');
  return [...tags];
};
(async () => {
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
      transaction: () => Promise.resolve(undefined),
      manager: {},
    })
    .overrideProvider(getQueueToken(NOTIFICATION_QUEUE))
    .useValue({ add: () => Promise.resolve({}), process: () => undefined, close: () => Promise.resolve(undefined) })
    .compile();
  const modules = moduleRef.get(ModulesContainer, { strict: false });
  const scanner = new MetadataScanner();
  const routes = [];
  for (const module of modules.values()) {
    for (const wrapper of module.controllers.values()) {
      const metatype = wrapper.metatype;
      if (!metatype) continue;
      const basePath = Reflect.getMetadata(PATH_METADATA, metatype);
      const classRoles = asArray(Reflect.getMetadata(ROLES_KEY, metatype));
      const classPermissions = asArray(Reflect.getMetadata(PERMISSIONS_KEY, metatype));
      const classGuards = asArray(Reflect.getMetadata(GUARDS_METADATA, metatype)).map(g => g?.name ?? 'UNKNOWN_GUARD');
      const prototype = metatype.prototype;
      for (const key of scanner.getAllFilteredMethodNames(prototype)) {
        const handler = prototype[key];
        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler);
        if (requestMethod === undefined) continue;
        const handlerPath = Reflect.getMetadata(PATH_METADATA, handler);
        const route = {
          controller: metatype.name,
          handler: String(key),
          method: methodToString(requestMethod),
          path: join(basePath, handlerPath),
          roles: asArray(Reflect.getMetadata(ROLES_KEY, handler)).length ? asArray(Reflect.getMetadata(ROLES_KEY, handler)) : classRoles,
          permissions: asArray(Reflect.getMetadata(PERMISSIONS_KEY, handler)).length ? asArray(Reflect.getMetadata(PERMISSIONS_KEY, handler)) : classPermissions,
          guards: [...asArray(Reflect.getMetadata(GUARDS_METADATA, handler)).map(g => g?.name ?? 'UNKNOWN_GUARD'), ...classGuards],
        };
        route.tags = classify(route);
        routes.push(route);
      }
    }
  }
  await moduleRef.close();
  const counts = {};
  for (const r of routes) for (const tag of r.tags) counts[tag] = (counts[tag] ?? 0) + 1;
  const output = {
    generated_at: new Date().toISOString(),
    source: 'actual Nest AppModule metadata; no source stubs or mocked HTTP responses',
    total_routes: routes.length,
    tag_counts: counts,
    routes: routes.sort((a,b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
  };
  writeFileSync(process.env.ROUTE_INVENTORY_OUTPUT ?? '/home/user/yara-care-phase-0/final-closure-2026-11-09/evidence/route-inventory.json', JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify({ total_routes: routes.length, tag_counts: counts }, null, 2));
})().catch(e => { console.error(e); process.exitCode = 1; });
