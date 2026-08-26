"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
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
const core_1 = require("@nestjs/core");
const swagger_1 = require("@nestjs/swagger");
const fs_1 = require("fs");
const path_1 = require("path");
const yaml = __importStar(require("js-yaml"));
const openapi_minimal_module_1 = require("../src/openapi-minimal.module");
async function main() {
    console.log('[openapi:build] Bootstrapping NestJS context...');
    // Note: AppModule imports many modules that need DB. We create the
    // app but don't init() it. SwaggerModule.createDocument introspects
    // the module graph statically (reflects on @ApiProperty, @ApiTags, etc.)
    // without executing providers.
    const app = await core_1.NestFactory.create(openapi_minimal_module_1.OpenApiMinimalModule, {
        logger: ['error', 'warn'],
        abortOnError: false,
    });
    const config = new swagger_1.DocumentBuilder()
        .setTitle('Salamat API')
        .setDescription('Salamat Backend API (V1). ' +
        'Auth: Bearer JWT. ' +
        'Idempotency: `Idempotency-Key` header on mutations. ' +
        'Request tracing: `X-Request-Id` header (echoed in response).')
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
    console.log('[openapi:build] Introspecting controllers (this may take a moment)...');
    const document = swagger_1.SwaggerModule.createDocument(app, config);
    const yamlStr = yaml.dump(document, { lineWidth: 120, noRefs: true });
    const outDir = (0, path_1.join)(process.cwd(), 'openapi');
    (0, fs_1.mkdirSync)(outDir, { recursive: true });
    const outPath = (0, path_1.join)(outDir, 'openapi-v1.yaml');
    (0, fs_1.writeFileSync)(outPath, yamlStr, 'utf-8');
    const pathCount = document.paths ? Object.keys(document.paths).length : 0;
    const schemaCount = document.components?.schemas
        ? Object.keys(document.components.schemas).length
        : 0;
    console.log(`[openapi:build] Wrote ${outPath} (${pathCount} paths, ${schemaCount} schemas)`);
    await app.close();
}
main().catch((err) => {
    console.error('[openapi:build] Failed:', err);
    process.exit(1);
});
