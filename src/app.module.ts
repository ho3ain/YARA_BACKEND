import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';

import { EventEmitterModule } from '@nestjs/event-emitter';
// import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';

import { AuthModule } from './modules/auth/auth.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { MedicationModule } from './modules/medication/medication.module';
import { NotificationModule } from './modules/notification/notification.module';
import { UserProfileModule } from './modules/userProfile/userProfile.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { PrescriptionModule } from './modules/prescription/prescription.module';
import { MeasurementModule } from './modules/measurement/mesurement.module';
import { ActivityModule } from './modules/activities/activity.module';
import { SymptomModule } from './modules/symptom/symptom.module';

import { SecurityModule } from './modules/security/security.module';
import { DbContextMiddleware } from './modules/security/middleware/db-context.middleware';

import { LoggingModule } from './utils/logging.module';

@Module({
  imports: [
    /**
     * ✅ Load .env globally
     */
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    /**
     * Core Infrastructure
     */
    LoggingModule,
    SecurityModule,

    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),

    ThrottlerModule.forRoot([
      {
        ttl: 60000, // 1 minute
        limit: 100, // 100 requests per minute
      },
    ]),

    // BullModule.forRoot({
    //   connection: {
    //     host: process.env.REDIS_HOST || 'localhost',
    //     port: Number(process.env.REDIS_PORT) || 6379,
    //   },
    // }),

    /**
     * ✅ Database Configuration
     */
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      username: process.env.DB_USERNAME || 'postgres',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'salamat_application',
      autoLoadEntities: true,
      synchronize: true, // ⚠️ disable in production
    }),

    /**
     * Core Modules
     */
    AuthModule,
    CommunicationModule,

    /**
     * Domain Modules
     */
    MedicationModule,
    NotificationModule,
    UserProfileModule,
    PharmacyModule,
    PrescriptionModule,
    MeasurementModule,
    ActivityModule,
    SymptomModule,
  ],

  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(DbContextMiddleware).forRoutes('*');
  }
}
