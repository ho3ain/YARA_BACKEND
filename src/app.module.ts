import {
  Logger,
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { resolveDbSynchronizeWithLogging } from './config/db-synchronize.policy';

import { EventEmitterModule } from '@nestjs/event-emitter';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';

import { AuthModule } from './modules/auth/auth.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { SupportModule } from './modules/support/support.module';
import { ProgressModule } from './modules/progress/progress.module';
import { ConnectionModule } from './modules/connection/connection.module';
import { MedicationModule } from './modules/medication/medication.module';
import { NotificationModule } from './modules/notification/notification.module';
import { UserProfileModule } from './modules/userProfile/userProfile.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { DoctorModule } from './modules/doctor/doctor.module';
import { PrescriptionModule } from './modules/prescription/prescription.module';
import { PrescriptionProductivityModule } from './modules/prescription-productivity/prescription-productivity.module';
import { MeasurementModule } from './modules/measurement/mesurement.module';
import { ActivityModule } from './modules/activities/activity.module';
import { SymptomModule } from './modules/symptom/symptom.module';
import { RoutineModule } from './modules/routine/routine.module';

import {
  SecurityModule,
  IdempotencyMiddleware,
} from './modules/security/security.module';
import { ConsentsModule } from './modules/consents/consents.module';
import { AdminUsersModule } from './modules/admin-users/admin-users.module';
import { AdminAnalyticsModule } from './modules/admin-analytics/admin-analytics.module';
import { AdminOverviewModule } from './modules/admin-overview/admin-overview.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { AdminVerificationModule } from './modules/admin-verification/admin-verification.module';
import { ContentModule } from './modules/content/content.module';
import { AccountDataModule } from './modules/account-data/account-data.module';
import { HealthConnectionModule } from './modules/health-connection/health-connection.module';
import { DbContextMiddleware } from './modules/security/middleware/db-context.middleware';

import { RequestIdMiddleware } from './common/middleware/request-id.middleware';

import { LoggingModule } from './utils/logging.module';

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
 *   - synchronize is resolved fail-closed (DBCFG-002 / RV-B016): production
 *     NEVER synchronizes even if DB_SYNCHRONIZE=true is set, and outside
 *     production it is opt-in for development/test only. Migrations are the
 *     only path for schema changes anywhere else.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    LoggingModule,
    SecurityModule,
    AdminUsersModule,
    AdminAnalyticsModule,
    AdminOverviewModule,
    OrganizationModule,
    AdminVerificationModule,
    // Settings surfaces (SET-001..014): consent matrix, data portability and the
    // health-connector state model. All three are account-scoped and authorised
    // by the same JWT guard chain the rest of the API uses.
    ConsentsModule,
    ContentModule,
    AccountDataModule,
    HealthConnectionModule,

    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),

    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),

    // BullModule root: optional Redis. If REDIS_HOST is unset,
    // skip the connection so the app still boots.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const host = config.get<string>('REDIS_HOST');
        if (!host) {
          return undefined as any;
        }
        return {
          connection: {
            host,
            port: Number(config.get<string>('REDIS_PORT')) || 6379,
          },
        };
      },
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST') || 'localhost',
        port: Number(config.get<string>('DB_PORT')) || 5432,
        username: config.get<string>('DB_USERNAME') || 'postgres',
        password: config.get<string>('DB_PASSWORD') || '',
        database: config.get<string>('DB_NAME') || 'salamat_application',
        autoLoadEntities: true,
        // OPS-043 e2e instrumentation: DB_LOGGING=all echoes every SQL
        // query to stdout so the query-count (N+1) gate can measure real
        // per-request counts. Default OFF — no behavior change.
        logging:
          (config.get<string>('DB_LOGGING') ?? '') === 'all'
            ? ['query']
            : false,
        // DBCFG-001 / DBCFG-002 (RV-B016, P1): synchronize is resolved by the
        // fail-closed policy in src/config/db-synchronize.policy.ts.
        //
        // This used to be `(config.get('DB_SYNCHRONIZE') ?? 'true') === 'true'`,
        // which defaults to TRUE when the variable is missing. A production
        // deployment that simply lacked the variable would boot with schema
        // synchronization on, letting TypeORM ALTER the live schema at startup
        // and drop columns/constraints it deemed surplus.
        //
        // Now: production NEVER synchronizes (an explicit request is refused
        // and logged); everywhere else it is opt-in and only for
        // development/test; `DB_SYNCHRONIZE=false` always wins.
        synchronize: resolveDbSynchronizeWithLogging({
          nodeEnv: config.get<string>('NODE_ENV'),
          dbSynchronize: config.get<string>('DB_SYNCHRONIZE'),
        }),
        // DBCONN-01: Connection pool + timeouts.
        extra: {
          max: Number(config.get<string>('DB_POOL_MAX')) || 10,
          idleTimeoutMillis:
            Number(config.get<string>('DB_POOL_IDLE_MS')) || 30000,
          connectionTimeoutMillis:
            Number(config.get<string>('DB_POOL_ACQUIRE_MS')) || 5000,
          // Statement timeout (ms) — prevents runaway queries.
          statement_timeout:
            Number(config.get<string>('DB_STATEMENT_TIMEOUT_MS')) || 30000,
        },
      }),
    }),

    AuthModule,
    CommunicationModule,
    SupportModule,
    ConnectionModule,

    MedicationModule,
    NotificationModule,
    UserProfileModule,
    PharmacyModule,
    DoctorModule,
    PrescriptionModule,
    PrescriptionProductivityModule,
    MeasurementModule,
    ActivityModule,
    SymptomModule,
    RoutineModule,
    // Health Progress dashboard: aggregation read model + PDF export + share
    // codes. Registered last because it reads across the domains above; it
    // imports their modules itself and adds no new coupling back into them.
    ProgressModule,
  ],

  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  private readonly logger = new Logger(AppModule.name);

  configure(consumer: MiddlewareConsumer) {
    // Phase 4C / P4-ERROR-02: Request ID middleware (global).
    // Generates or echoes X-Request-Id header for every request.
    // The ID is available in the request, the response header,
    // and in the error response body (correlation_id).
    consumer.apply(RequestIdMiddleware).forRoutes('*');

    // Database context (always)
    consumer.apply(DbContextMiddleware).forRoutes('*');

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
      .apply(IdempotencyMiddleware)
      .exclude(
        { path: 'support/tickets', method: RequestMethod.POST },
        { path: 'support/tickets/{*path}', method: RequestMethod.POST },
      )
      .forRoutes(
        // Replace legacy string wildcards with explicit controller boundaries
        // to avoid `path-to-regexp` v8 deprecation warnings.
        { path: 'prescriptions/(.*)', method: RequestMethod.ALL },
        { path: 'pharmacy/(.*)', method: RequestMethod.ALL },
        { path: 'symptoms/(.*)', method: RequestMethod.ALL },
        { path: 'routines/(.*)', method: RequestMethod.ALL },
        { path: 'notifications/(.*)', method: RequestMethod.ALL },
        { path: 'medication/(.*)', method: RequestMethod.ALL },
        { path: 'measurement/(.*)', method: RequestMethod.ALL },
        // Personalised content platform: reader signals, journey enrolment,
        // campaign telemetry and every admin mutation are retry-safe when the
        // client sends an `idempotency-key` (the middleware is a no-op without
        // it, so reads and non-retried writes are untouched).
        { path: 'content/(.*)', method: RequestMethod.ALL },
        // OPS-047: the support surface joins the same best-effort replay
        // cache. The path uses the NATIVE path-to-regexp v8 named-wildcard
        // syntax (`{*path}`) — verified against path-to-regexp 8.4.2 +
        // @nestjs/core 11.2.3 (the legacy `support/(.*)` spelling is rejected
        // by v8 outright and only survives through Nest's LegacyRouteConverter
        // auto-convert, which also logs a deprecation warning; `support/{*path}`
        // compiles natively). The two STRICT-idempotency mutations are
        // EXCLUDED from this principal-less cache: POST /support/tickets and
        // POST /support/tickets/{*path}/messages enforce the OPS-047 contract
        // INSIDE the service (method+path+key+PRINCIPAL scoping, payload-conflict
        // 409) against public.api_idempotency_keys / the OPS-040 message dedupe
        // — a pre-guard replay would silently answer a different principal and
        // hide those conflicts.
        { path: 'support/{*path}', method: RequestMethod.ALL },
      );
  }
}
