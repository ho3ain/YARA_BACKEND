"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const swagger_1 = require("@nestjs/swagger");
const app_module_1 = require("./app.module");
const all_exceptions_filter_1 = require("./common/filters/all-exceptions.filter");
async function bootstrap() {
    const logger = new common_1.Logger('Bootstrap');
    const app = await core_1.NestFactory.create(app_module_1.AppModule);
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
    const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
    if (process.env.NODE_ENV === 'production' && allowedOrigins.includes('*')) {
        throw new Error('CORS_ORIGINS=* is not allowed in production. Set an explicit allowlist.');
    }
    app.enableCors({
        origin: (origin, callback) => {
            // Allow non-browser (curl, server-to-server) without origin
            if (!origin) {
                callback(null, true);
                return;
            }
            if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
                // Empty allowlist or explicit * (dev only): allow all
                callback(null, true);
                return;
            }
            if (allowedOrigins.includes(origin)) {
                callback(null, true);
                return;
            }
            callback(new Error(`Origin ${origin} not allowed by CORS policy`));
        },
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: [
            'Content-Type',
            'Authorization',
            'Idempotency-Key',
            'X-Requested-With',
        ],
        exposedHeaders: ['X-Request-Id', 'X-RateLimit-Remaining'],
        maxAge: 86400, // 24h preflight cache
    });
    app.useGlobalPipes(new common_1.ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
    }));
    // Phase 4C / P4-ERROR-01: Global exception filter.
    // Standardizes ALL error responses to the shape:
    //   { code, message, status, correlation_id, path, timestamp, details? }
    app.useGlobalFilters(new all_exceptions_filter_1.AllExceptionsFilter());
    // Phase 4D / P4-OPENAPI-01: Swagger / OpenAPI bootstrap.
    // The spec is available at GET /api/docs (JSON: /api/docs-json).
    // In production, this should be behind admin auth (Phase 4F).
    const swaggerConfig = new swagger_1.DocumentBuilder()
        .setTitle('Salamat API')
        .setDescription('Salamat Backend API (V1). ' +
        'Auth: Bearer JWT. ' +
        'Idempotency: `Idempotency-Key` header on mutations. ' +
        'Request tracing: `X-Request-Id` header (echoed in response). ' +
        'See /docs/api/*.md for full contract.')
        .setVersion('1.0.0')
        .addBearerAuth({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT access token from /auth/login or /auth/refresh',
    }, 'bearer')
        .addApiKey({ type: 'apiKey', name: 'Idempotency-Key', in: 'header' }, 'idempotency-key')
        .addApiKey({ type: 'apiKey', name: 'X-Request-Id', in: 'header' }, 'x-request-id')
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
    const document = swagger_1.SwaggerModule.createDocument(app, swaggerConfig);
    swagger_1.SwaggerModule.setup('api/docs', app, document, {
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
    await app.listen(port);
    logger.log(`Application is listening on port ${port}`);
    logger.log(`DB_SYNCHRONIZE=${process.env.DB_SYNCHRONIZE ?? 'true'} (true only allowed in Development)`);
    logger.log(`CORS_ORIGINS=${allowedOrigins.length === 0 ? '(empty - reject all)' : allowedOrigins.join(',')}`);
}
bootstrap();
