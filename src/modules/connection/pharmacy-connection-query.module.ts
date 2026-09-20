import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Patient } from '../../entities/user-profiles/patient.entity';
import { Connection } from './entities/connection.entity';
import { PharmacyConnectionQueryService } from './services/pharmacyConnectionQuery.service';

/**
 * Dependency-free read module for the Phase-1 Connection Architecture
 * (see PharmacyConnectionQueryService). It imports ONLY the entity
 * repositories, so PrescriptionModule / PharmacyModule / UserProfileModule
 * can consume it without creating module cycles — and without duplicating
 * the connection semantics anywhere.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Connection, Patient])],
  providers: [PharmacyConnectionQueryService],
  exports: [PharmacyConnectionQueryService],
})
export class PharmacyConnectionQueryModule {}
