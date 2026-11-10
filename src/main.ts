import { json } from 'express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import {
  createCorsOriginCallback,
  describeCorsDecision,
  resolveCorsOriginsWithLogging,
} from './config/cors-origin.policy';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Bounded full CVs may exceed Express's 100 KB default (45 nested entries).
  // Keep the larger budget scoped to owner presentation routes, not the whole API.
  app.use('/professionals/me', json({ limit: '512kb' }));

  // PH3-SEC-01: CORS allowlist. NestJS default is `*` which is
  // dangerous for production. We require an explicit env-driven
  // allowlist. The default list is empty (no origins) so a
  // misconfigured production deploy will refuse all browser
  // requests — fail-closed, not fail-open.
  //
  // CORS_ORIGINS: comma-separated list of allowed origins.
  //   - "*" is rejected in production to prevent token exfiltration
  //     via cross-origin XHR.
  //   - For dev, the value "http://localhost:3001,http://localhost:19006"
  //     covers Next.js dev server and Expo Go.
  //   - The exact match is enforced (no regex, no prefix match).
  // CORSCFG-001 (RV-B017, P2): the allowlist is resolved — and the origin
  // callback built — by the fail-closed policy in
  // src/config/cors-origin.policy.ts. This used to be inline here as:
  //
  //     if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
  //       callback(null, true); // "Empty allowlist or explicit * (dev only)"
  //     }
  //
  // which put an UNSET CORS_ORIGINS on the same branch as an explicit wildcard
  // and allowed EVERY browser origin with `credentials: true` — the exact
  // opposite of the comment above and of the startup banner below, which
  // printed "(empty - reject all)". The policy now denies when nothing is
  // configured, honours `*` only outside production, and refuses `*` at boot in
  // production with the same message as before.
  const corsDecision = resolveCorsOriginsWithLogging(
    {
      nodeEnv: process.env.NODE_ENV,
      corsOrigins: process.env.CORS_ORIGINS,
    },
    logger,
  );

  app.enableCors({
    origin: createCorsOriginCallback(corsDecision),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'If-Match',
      'Authorization',
      'Idempotency-Key',
      'X-Requested-With',
      // the operations panel stamps every request with a correlation id
      // (axios interceptor); without it cross-origin preflights fail
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id', 'X-RateLimit-Remaining'],
    maxAge: 86400, // 24h preflight cache
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // Phase 4C / P4-ERROR-01: Global exception filter.
  // Standardizes ALL error responses to the shape:
  //   { code, message, status, correlation_id, path, timestamp, details? }
  app.useGlobalFilters(new AllExceptionsFilter());

  // Phase 4D / P4-OPENAPI-01: Swagger / OpenAPI bootstrap.
  // The spec is available at GET /api/docs (JSON: /api/docs-json).
  // In production, this should be behind admin auth (Phase 4F).
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Salamat API')
    .setDescription(
      'Salamat Backend API (V1). ' +
        'Auth: Bearer JWT. ' +
        'Idempotency-Key is supported only by explicitly documented operations; it is not a global guarantee. ' +
        'Request tracing: `X-Request-Id` header (echoed in response). ' +
        'See /docs/api/*.md for full contract.',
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

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  // DBCONN-02: Graceful shutdown. When the process receives
  // SIGTERM (Kubernetes pod termination, Docker stop, Ctrl+C),
  // NestJS will:
  //   1. Stop accepting new HTTP connections.
  //   2. Finish in-flight requests (within shutdownTimeout).
  //   3. Call `onApplicationShutdown` hooks — including
  //      TypeORM's connection close — releasing pool connections
  //      back to PostgreSQL.
  // This avoids the "connection forcibly closed" log noise in dev
  // and the "draining connections" wait in prod.
  app.enableShutdownHooks();

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');

  logger.log(`Application is listening on port ${port}`);
  logger.log(
    `DB_SYNCHRONIZE=${process.env.DB_SYNCHRONIZE ?? 'true'} (true only allowed in Development)`,
  );
  logger.log(`CORS_ORIGINS=${describeCorsDecision(corsDecision)}`);
}

// BOOTCFG-002 (RV-B019, P2): a failed boot must be LOUD and FATAL.
//
// `bootstrap()` used to be invoked bare. `winston` — a direct dependency —
// registers a `process.on('unhandledRejection')` listener, and registering ANY
// such listener disables Node's default "terminate the process on an unhandled
// rejection" behaviour. Every throw inside bootstrap was therefore swallowed.
//
// Observed symptom: with NODE_ENV=production and CORS_ORIGINS=*, the boot guard
// throws AFTER all 43 modules have initialized with live DB/Redis handles. The
// process then stays ALIVE indefinitely — never listening, never exiting,
// printing nothing at all. A process supervisor (systemd, Docker, k8s) sees a
// "running" service that serves no traffic, and the operator gets no message
// explaining why. Reproduced twice; the same run with CORS_ORIGINS unset or set
// to an explicit allowlist reaches "Application is listening" in ~2s.
//
// Now any boot failure is written to stderr and the process exits non-zero, so
// the orchestrator can restart it or fail the deployment visibly.
bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;

  // stderr first: async log transports can drop the final record when the
  // process exits immediately afterwards.
  process.stderr.write(`[Bootstrap] Application failed to start: ${message}\n`);
  if (stack) {
    process.stderr.write(`${stack}\n`);
  }
  new Logger('Bootstrap').error(
    `Application failed to start: ${message}`,
    stack,
  );

  process.exit(1);
});
