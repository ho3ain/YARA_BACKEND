import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Connection } from './entities/connection.entity';
import { User } from '../../entities/auth/user.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { ConnectionAudit } from './entities/connectionAudit.entity';
import { ConnectionRequest } from './entities/connectionRequest.entity';
import { ConnectionAuditService } from './services/connectionAudit.service';
import { ConnectionCodeService } from './services/connectionCode.service';
import { ConnectionRequestService } from './services/connectionRequest.service';
import { ConnectionService } from './services/connection.service';
import { NotificationModule } from '../notification/notification.module';
import { ConnectionController } from './controllers/connection.controller';
import { ConnectionRequestController } from './controllers/connectionRequest.controller';
import { AuthModule } from '../auth/auth.module';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PrescriptionModule } from '../prescription/prescription.module';
import { PharmacyConnectionQueryModule } from './pharmacy-connection-query.module';
import { SecurityModule } from '../security/security.module';

/**
 * ConnectionModule — Generic Connection System (V1.1.0 additive).
 *
 * V1 use case: Caregiver. Enabled today: Caregiver, Doctor, Pharmacy
 * (Pharmacy Phase-1 — accept is membership-gated via PharmacistContextService,
 * re-exported by PrescriptionModule; no module cycle).
 * Future: Family, Clinic, Treatment Team.
 *
 * Architecture:
 *   - 3 entities: ConnectionRequest, Connection, ConnectionAudit
 *   - 4 services: Code, Request, Connection, Audit
 *   - 2 controllers: ConnectionRequest (lifecycle), Connection (post-accept)
 *   - 1 guard: roles (light; primary authorization is at service layer)
 *
 * Security:
 *   - Code/QR ref hashed in DB (SHA-256)
 *   - Constant-time comparison
 *   - Rate limiting on /lookup (5 per minute per account)
 *   - Single-use enforcement
 *   - TTL enforced (default 10 min, configurable)
 *   - Self-connection rejected
 *   - Duplicate connection rejected
 *   - All events audited
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Connection,
      ConnectionRequest,
      ConnectionAudit,
      User,
      Patient,
      Caregiver,
      Doctor,
    ]),
    AuthModule,
    SecurityModule,
    // PharmacistContextService — the canonical OPS-012 membership scope used
    // to gate + anchor PHARMACY connection accepts. PrescriptionModule does
    // NOT import ConnectionModule, so this is acyclic.
    PrescriptionModule,
    // Spec §10.2 lifecycle notifications (in-app; acyclic — NotificationModule
    // does not import ConnectionModule).
    NotificationModule,
    // Phase-2: the dependency-free read layer used for the patient_id bridge
    // in the pharmacy connections projection (no cycle — it imports nothing).
    PharmacyConnectionQueryModule,
  ],
  controllers: [ConnectionController, ConnectionRequestController],
  providers: [
    ConnectionCodeService,
    ConnectionRequestService,
    ConnectionService,
    ConnectionAuditService,
    PermissionGuard,
  ],
  exports: [ConnectionService, ConnectionRequestService, ConnectionCodeService],
})
export class ConnectionModule {}
