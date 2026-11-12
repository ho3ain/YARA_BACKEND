import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ConsentsModule } from '../consents/consents.module';
import { HealthConnector } from './entities/health-connector.entity';
import { HealthObservation } from './entities/health-observation.entity';
import { HealthConnectionController } from './controllers/healthConnection.controller';
import { HealthConnectionService } from './services/healthConnection.service';

/**
 * HealthConnectionModule (SET-008).
 *
 * Owns the *server half* of a Health Connect / HealthKit integration: who is
 * connected, what they granted, the samples the device chose to hand over, and
 * their removal. The device half is intentionally absent from this build — no
 * native SDK is installed, so `src/features/health` on the client reports
 * `unavailable_on_build` from its own capability probe instead of pretending.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([HealthConnector, HealthObservation]),
    ConsentsModule,
  ],
  controllers: [HealthConnectionController],
  providers: [HealthConnectionService],
  exports: [HealthConnectionService],
})
export class HealthConnectionModule {}
