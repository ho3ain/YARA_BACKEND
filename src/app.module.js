"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var AppModule_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const core_1 = require("@nestjs/core");
const config_1 = require("@nestjs/config");
const event_emitter_1 = require("@nestjs/event-emitter");
const bullmq_1 = require("@nestjs/bullmq");
const schedule_1 = require("@nestjs/schedule");
const throttler_1 = require("@nestjs/throttler");
const auth_module_1 = require("./modules/auth/auth.module");
const communication_module_1 = require("./modules/communication/communication.module");
const connection_module_1 = require("./modules/connection/connection.module");
const medication_module_1 = require("./modules/medication/medication.module");
const notification_module_1 = require("./modules/notification/notification.module");
const userProfile_module_1 = require("./modules/userProfile/userProfile.module");
const pharmacy_module_1 = require("./modules/pharmacy/pharmacy.module");
const prescription_module_1 = require("./modules/prescription/prescription.module");
const mesurement_module_1 = require("./modules/measurement/mesurement.module");
const activity_module_1 = require("./modules/activities/activity.module");
const symptom_module_1 = require("./modules/symptom/symptom.module");
const routine_module_1 = require("./modules/routine/routine.module");
const security_module_1 = require("./modules/security/security.module");
const db_context_middleware_1 = require("./modules/security/middleware/db-context.middleware");
const request_id_middleware_1 = require("./common/middleware/request-id.middleware");
const logging_module_1 = require("./utils/logging.module");
/**
 * Application root.
 *
 * Runtime safety:
 *   - Redis is OPTIONAL. When `REDIS_HOST` is not set, BullModule
 *     uses a no-op connection stub so that development and CI
 *     environments without Redis can still boot. The Notification
 *     worker continues to function via the in-process Notification
 *     worker (registered by NotificationModule) and the cron-based
 *     recovery sweep in NotificationCronService.
 *   - IdempotencyMiddleware is wired only on POST/PUT/PATCH/DELETE
 *     routes that opt-in via the `idempotency-key` header.
 *   - synchronize=true is for development only. Staging/Production
 *     must use synchronize=false + migrations.
 */
let AppModule = AppModule_1 = class AppModule {
    constructor() {
        this.logger = new common_1.Logger(AppModule_1.name);
    }
    configure(consumer) {
        // Phase 4C / P4-ERROR-02: Request ID middleware (global).
        // Generates or echoes X-Request-Id header for every request.
        // The ID is available in the request, the response header,
        // and in the error response body (correlation_id).
        consumer.apply(request_id_middleware_1.RequestIdMiddleware).forRoutes('*');
        // Database context (always)
        consumer.apply(db_context_middleware_1.DbContextMiddleware).forRoutes('*');
        // Idempotency: apply to mutation routes that opt-in via the
        // `idempotency-key` header. The middleware is a no-op when the
        // header is absent. Coverage scope (Phase 1 / PH1-SEC-003):
        //   - prescriptions/*  (idempotency_key on entity, Epic 10)
        //   - pharmacy/*       (idempotency_key on entity, Epic 10)
        //   - symptoms/*       (one-log-per-day DB unique, Epic 8)
        //   - routines/*       (UQ_routine_task_occurrence, Epic 11)
        //   - notifications/*  (idempotency_key on entity, Epic 9)
        //   - medication/*     (PatientMedication partial unique, Epic 3)
        //   - measurement/*    (unique component key, Epic 6)
        // Other modules (auth, userProfile, reminder-core, activities)
        // either do not need idempotency (read-mostly) or rely on
        // server-side request semantics (login/refresh).
        consumer
            .apply(security_module_1.IdempotencyMiddleware)
            .forRoutes('prescriptions/*', 'pharmacy/*', 'symptoms/*', 'routines/*', 'notifications/*', 'medication/*', 'measurement/*');
    }
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = AppModule_1 = __decorate([
    (0, common_1.Module)({
        imports: [
            config_1.ConfigModule.forRoot({
                isGlobal: true,
                envFilePath: '.env',
            }),
            logging_module_1.LoggingModule,
            security_module_1.SecurityModule,
            schedule_1.ScheduleModule.forRoot(),
            event_emitter_1.EventEmitterModule.forRoot(),
            throttler_1.ThrottlerModule.forRoot([
                {
                    ttl: 60000,
                    limit: 100,
                },
            ]),
            // BullModule root: optional Redis. If REDIS_HOST is unset,
            // skip the connection so the app still boots.
            bullmq_1.BullModule.forRootAsync({
                inject: [config_1.ConfigService],
                useFactory: (config) => {
                    const host = config.get('REDIS_HOST');
                    if (!host) {
                        return undefined;
                    }
                    return {
                        connection: {
                            host,
                            port: Number(config.get('REDIS_PORT')) || 6379,
                        },
                    };
                },
            }),
            typeorm_1.TypeOrmModule.forRootAsync({
                inject: [config_1.ConfigService],
                useFactory: (config) => ({
                    type: 'postgres',
                    host: config.get('DB_HOST') || 'localhost',
                    port: Number(config.get('DB_PORT')) || 5432,
                    username: config.get('DB_USERNAME') || 'postgres',
                    password: config.get('DB_PASSWORD') || '',
                    database: config.get('DB_NAME') || 'salamat_application',
                    autoLoadEntities: true,
                    // DBCFG-001: synchronize is controlled by env. Development
                    // defaults to true; Staging/Production MUST set
                    // DB_SYNCHRONIZE=false. Migrations are the only path
                    // for non-Development schema changes.
                    synchronize: (config.get('DB_SYNCHRONIZE') ?? 'true') === 'true',
                    // DBCONN-01: Connection pool + timeouts.
                    extra: {
                        max: Number(config.get('DB_POOL_MAX')) || 10,
                        idleTimeoutMillis: Number(config.get('DB_POOL_IDLE_MS')) || 30000,
                        connectionTimeoutMillis: Number(config.get('DB_POOL_ACQUIRE_MS')) || 5000,
                        // Statement timeout (ms) — prevents runaway queries.
                        statement_timeout: Number(config.get('DB_STATEMENT_TIMEOUT_MS')) || 30000,
                    },
                }),
            }),
            auth_module_1.AuthModule,
            communication_module_1.CommunicationModule,
            connection_module_1.ConnectionModule,
            medication_module_1.MedicationModule,
            notification_module_1.NotificationModule,
            userProfile_module_1.UserProfileModule,
            pharmacy_module_1.PharmacyModule,
            prescription_module_1.PrescriptionModule,
            mesurement_module_1.MeasurementModule,
            activity_module_1.ActivityModule,
            symptom_module_1.SymptomModule,
            routine_module_1.RoutineModule,
        ],
        providers: [
            {
                provide: core_1.APP_GUARD,
                useClass: throttler_1.ThrottlerGuard,
            },
        ],
    })
], AppModule);
