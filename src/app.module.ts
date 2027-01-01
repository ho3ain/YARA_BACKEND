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
import { ProviderFoundationModule } from './modules/provider-foundation/provider.module';
import { ProfessionalModule } from './modules/public-professionals/professional.module';
import { UserProfileModule } from './modules/userProfile/userProfile.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { DoctorModule } from './modules/doctor/doctor.module';
import { PrescriptionModule } from './modules/prescription/prescription.module';
import { PrescriptionProductivityModule } from './modules/prescription-productivity/prescription-productivity.module';
import { MeasurementModule } from './modules/measurement/mesurement.module';
import { ActivityModule } from './modules/activities/activity.module';
import { SymptomModule } from './modules/symptom/symptom.module';
import { RoutineModule } from './modules/routine/routine.module';
import { CareTaskModule } from './modules/care-task/care-task.module';
import { CareHandoverModule } from './modules/care-handover/care-handover.module';
import { ReportModule } from './modules/report/report.module';
import { ServiceCaseModule } from './modules/service-case/service-case.module';
import { PharmacistServicesModule } from './modules/pharmacist-services/pharmacist-services.module';
import { ConsultationCommerceModule } from './modules/consultation-commerce/consultation-commerce.module';
import { ConsultationLifecycleModule } from './modules/consultation-lifecycle/consultation-lifecycle.module';
import { IntakeModule } from './modules/intake/intake.module';
import { DataSharingModule } from './modules/data-sharing/data-sharing.module';
import { SafetyModule } from './modules/safety/safety.module';
import { CareMatchingModule } from './modules/care-matching/care-matching.module';
import { BookingModule } from './modules/booking/booking.module';
import { ConsultationModule } from './modules/consultation/consultation.module';
import { CommunityModule } from './modules/community/community.module';
import { ForYouModule } from './modules/for-you/for-you.module';
import { CalendarModule } from './modules/calendar/calendar.module';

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
          return undefined as never;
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
        // DBCONN-01 / BOOT-SCHED-001: Connection pool + timeouts.
        // A 5s acquire timeout was too tight when several schedulers started
        // on the same second; combined with the staggered cron schedules this
        // removes the `Connection terminated due to connection timeout` burst.
        // keepAlive prevents an idle pooled socket being dropped by a NAT /
        // laptop sleep and then surfacing as a mid-transaction error.
        extra: {
          max: Number(config.get<string>('DB_POOL_MAX')) || 10,
          idleTimeoutMillis:
            Number(config.get<string>('DB_POOL_IDLE_MS')) || 30000,
          connectionTimeoutMillis:
            Number(config.get<string>('DB_POOL_ACQUIRE_MS')) || 15000,
          keepAlive:
            (config.get<string>('DB_POOL_KEEPALIVE') ?? 'true') !== 'false',
          keepAliveInitialDelayMillis:
            Number(config.get<string>('DB_POOL_KEEPALIVE_IDLE_MS')) || 10000,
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
    ProfessionalModule,
    ProviderFoundationModule,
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

    CareTaskModule,
    CareHandoverModule,
    ReportModule,
    // Sprint 1 — shared Case Core first, then the pharmacist domain that
    // consumes it. The core has no dependency back on any service domain.
    ServiceCaseModule,
    PharmacistServicesModule,
    ConsultationCommerceModule,
    ConsultationLifecycleModule,
    IntakeModule,
    DataSharingModule,
    SafetyModule,
    CareMatchingModule,
    BookingModule,
    ConsultationModule,
    CommunityModule,
    ForYouModule,
    CalendarModule,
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

    // The legacy pre-guard cache is a pass-through: it cannot safely
    // authorize resource access or atomically commit a mutation. A header
    // alone does NOT make a route retry-safe; only explicitly implemented
    // transactional domain-level idempotency provides that guarantee.
    consumer
      .apply(IdempotencyMiddleware)
      .exclude(
        { path: 'support/tickets', method: RequestMethod.POST },
        { path: 'support/tickets/{*path}', method: RequestMethod.POST },
      )
      .forRoutes(
        // BOOT-ROUTE-001: NestJS 11 / path-to-regexp v8 no longer accepts the
        // legacy `(.*)` wildcard. It emitted eight LegacyRouteConverter WARNs
        // and auto-converted them at boot. Use the named-wildcard form instead;
        // the matched controller boundaries are unchanged.
        { path: 'prescriptions/{*path}', method: RequestMethod.ALL },
        { path: 'pharmacy/{*path}', method: RequestMethod.ALL },
        { path: 'symptoms/{*path}', method: RequestMethod.ALL },
        { path: 'routines/{*path}', method: RequestMethod.ALL },
        { path: 'notifications/{*path}', method: RequestMethod.ALL },
        { path: 'medication/{*path}', method: RequestMethod.ALL },
        { path: 'measurement/{*path}', method: RequestMethod.ALL },
        { path: 'content/{*path}', method: RequestMethod.ALL },
        // Support's strict mutations have their own service-level contract.
        { path: 'support/{*path}', method: RequestMethod.ALL },
      );
  }
}
