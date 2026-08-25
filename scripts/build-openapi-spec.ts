/**
 * OpenAPI spec builder (Phase 4D / P4-OPENAPI-01 + P4-OPENAPI-02).
 *
 * This script builds the OpenAPI spec by introspecting controller
 * classes and DTOs WITHOUT booting the full NestJS app (no DB, no HTTP).
 *
 * Why standalone: the full app requires DB/Redis to init modules.
 * This script only needs the controllers, DTOs, and SwaggerModule.
 *
 * Usage:
 *   npx ts-node scripts/build-openapi-spec.ts
 *
 * Output:
 *   openapi/openapi-v1.yaml
 *
 * The output matches what SwaggerModule.setup('/api/docs', ...) would
 * produce when the app boots.
 */
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import * as yaml from 'js-yaml';
import { OpenApiMinimalModule } from '../src/openapi-minimal.module';

async function main() {
  console.log('[openapi:build] Bootstrapping NestJS context...');

  // Note: AppModule imports many modules that need DB. We create the
  // app but don't init() it. SwaggerModule.createDocument introspects
  // the module graph statically (reflects on @ApiProperty, @ApiTags, etc.)
  // without executing providers.
  const app = await NestFactory.create(OpenApiMinimalModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });

  const config = new DocumentBuilder()
    .setTitle('Salamat API')
    .setDescription(
      'Salamat Backend API (V1). ' +
        'Auth: Bearer JWT. ' +
        'Idempotency: `Idempotency-Key` header on mutations. ' +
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
    .addTag('medication', 'Medication catalog, plans, intake, inventory, refills')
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

  console.log('[openapi:build] Introspecting controllers (this may take a moment)...');

  const document = SwaggerModule.createDocument(app, config);

  const yamlStr = yaml.dump(document, { lineWidth: 120, noRefs: true });

  const outDir = join(process.cwd(), 'openapi');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'openapi-v1.yaml');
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
