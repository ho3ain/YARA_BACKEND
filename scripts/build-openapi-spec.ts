/**
 * Generate OpenAPI from the actual application module and controllers.
 * This is NOT an offline introspector: startup needs a migrated local test DB
 * and Redis. The safety gate prevents accidentally running bootstrap DDL on
 * production or other non-test databases. OPENAPI_OUTPUT may select a file.
 */
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname, join, resolve } from 'path';
import * as yaml from 'js-yaml';
import { AppModule } from '../src/app.module';

async function main() {
  console.log('[openapi:build] Bootstrapping NestJS context...');

  if (
    process.env.NODE_ENV !== 'test' ||
    !['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST ?? '') ||
    !/^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '') ||
    process.env.DB_SYNCHRONIZE !== 'false'
  ) {
    throw new Error(
      'OpenAPI generation is restricted to a migrated local yara_care_test database with synchronization disabled',
    );
  }
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });

  const config = new DocumentBuilder()
    .setTitle('Salamat API')
    .setDescription(
      'Salamat Backend API (V1). ' +
        'Auth: Bearer JWT. ' +
        'Idempotency-Key is supported only by explicitly documented operations; it is not a global guarantee. ' +
        'Request tracing: `X-Request-Id` header (echoed in response).',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT access token from /auth/login or /auth/refresh',
      },
      'bearer',
    )
    .addApiKey(
      { type: 'apiKey', name: 'Idempotency-Key', in: 'header' },
      'idempotency-key',
    )
    .addApiKey(
      { type: 'apiKey', name: 'X-Request-Id', in: 'header' },
      'x-request-id',
    )
    .addTag('auth', 'Authentication & user session')
    .addTag('userProfile', 'Patient, caregiver, pharmacist profile management')
    .addTag(
      'medication',
      'Medication catalog, plans, intake, inventory, refills',
    )
    .addTag('measurement', 'Measurements: catalog, plans, records')
    .addTag('activity', 'Activity plans and logs')
    .addTag('symptom', 'Symptom plans and logs')
    .addTag('routine', 'Routine plans, blocks, items, tasks')
    .addTag('reminder-core', 'Reminders: today, history, lifecycle')
    .addTag('reminder-core-admin', 'Admin reminder controls')
    .addTag('notification', 'Notifications and preferences')
    .addTag('notification-admin', 'Admin notification controls')
    .addTag('pharmacy', 'Pharmacy and branch management')
    .addTag('prescription', 'Prescription management (pharmacist + patient)')
    .addTag('medication-adherence', 'Adherence reports and timeline')
    .build();

  console.log(
    '[openapi:build] Introspecting controllers (this may take a moment)...',
  );

  // Complete module/queue initialization before closing. Closing a BullMQ
  // connection while its Redis handshake is still in flight can otherwise
  // produce an unhandled "Connection is closed" rejection after writing YAML.
  await app.init();
  const document = SwaggerModule.createDocument(app, config);

  // Optional runtime registration evidence (including registration order).
  // Swagger metadata alone cannot prove that an Express route is registered.
  if (process.env.ROUTE_INVENTORY_OUTPUT) {
    type RouteLayer = {
      route?: { path?: string | string[]; methods?: Record<string, boolean> };
    };
    const expressApp: { router?: { stack?: RouteLayer[] } } = app
      .getHttpAdapter()
      .getInstance();
    const registered = (expressApp.router?.stack ?? []).flatMap(
      (layer, index) => {
        const route = layer.route;
        if (!route?.path || !route.methods) return [];
        const paths = Array.isArray(route.path) ? route.path : [route.path];
        return paths.flatMap((path) =>
          Object.entries(route.methods ?? {})
            .filter(([, enabled]) => enabled)
            .map(([method]) => ({ index, method: method.toUpperCase(), path })),
        );
      },
    );
    const inventoryPath = resolve(process.env.ROUTE_INVENTORY_OUTPUT);
    mkdirSync(dirname(inventoryPath), { recursive: true });
    writeFileSync(inventoryPath, JSON.stringify(registered, null, 2) + '\n');
    console.log(
      `[openapi:build] Wrote ${registered.length} runtime route registrations to ${inventoryPath}`,
    );
  }

  const yamlStr = yaml.dump(document, { lineWidth: 120, noRefs: true });

  const curatedPath = join(process.cwd(), 'openapi', 'openapi-v1.yaml');
  const outPath = process.env.OPENAPI_OUTPUT
    ? resolve(process.env.OPENAPI_OUTPUT)
    : curatedPath;

  // Safety guard (learned the hard way): the checked-in spec is the CURATED
  // contract — it carries permission/idempotency wording and hand-written
  // responses that the Swagger generator cannot reproduce, and this script used
  // to overwrite it by default when OPENAPI_OUTPUT was unset. Refuse that
  // unless the caller says so explicitly.
  if (outPath === curatedPath && process.env.OPENAPI_WRITE_TRACKED !== '1') {
    throw new Error(
      'Refusing to overwrite the curated openapi/openapi-v1.yaml. ' +
        'Set OPENAPI_OUTPUT=/path/to/runtime.yaml to write the runtime document, ' +
        'or OPENAPI_WRITE_TRACKED=1 if you really intend to replace the curated contract.',
    );
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, yamlStr, 'utf-8');

  const pathCount = document.paths ? Object.keys(document.paths).length : 0;
  const schemaCount = document.components?.schemas
    ? Object.keys(document.components.schemas).length
    : 0;

  console.log(
    `[openapi:build] Wrote ${outPath} (${pathCount} paths, ${schemaCount} schemas)`,
  );

  await app.close();
}

main().catch((err) => {
  console.error('[openapi:build] Failed:', err);
  process.exit(1);
});
