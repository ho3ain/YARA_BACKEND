import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';

/**
 * Data source attribution for report rows.
 * Every report record should carry its source so consumers can distinguish
 * patient-self entries from caregiver-logged or device-imported entries.
 */
export type DataSourceType = 'patient' | 'caregiver' | 'device' | 'imported';

export interface DataAttribution {
  source: DataSourceType;
  recordedByUserId: string | null;
  recordedAt: Date;
  eventTime?: Date;
  syncedAt?: Date;
}

/**
 * ReportAccessService — gate for report and adherence endpoints.
 *
 * Reports are sensitive aggregated data. Access requires:
 *   1. Active relationship between actor and subject
 *   2. VIEW_REPORTS or VIEW_ADHERENCE permission on that relationship
 *   3. Scope limited to the subject's data only (no cross-patient leakage)
 */
@Injectable()
export class ReportAccessService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
  ) {}

  /**
   * Authorize a caregiver to view reports/adherence for a patient.
   * Throws ForbiddenException if not authorized.
   */
  async authorizeReportAccess({
    actorUserId,
    patientId,
    requiredPermission,
  }: {
    actorUserId: string;
    patientId: string;
    requiredPermission: CaregiverPermission.VIEW_REPORTS | CaregiverPermission.VIEW_ADHERENCE;
  }): Promise<{ patient: Patient; caregiver: Caregiver; connection: Connection }> {
    const caregiver = await this.caregiverRepo.findOne({
      where: { user_id: actorUserId },
    });
    if (!caregiver) {
      throw new ForbiddenException({
        error_code: 'SUBJECT_ACCESS_DENIED',
        message: 'Caregiver profile not found for actor.',
      });
    }

    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
    });
    if (!patient) {
      throw new NotFoundException('Patient not found');
    }

    // Self-patients cannot be report subjects via caregiver path
    if (patient.user_id === actorUserId) {
      throw new ForbiddenException({
        error_code: 'SUBJECT_ACCESS_DENIED',
        message: 'Cannot view reports for self via caregiver path.',
      });
    }

    const connection = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patient.patient_id,
        acceptor_person_id: caregiver.caregiver_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });

    if (!connection || !connection.isActive()) {
      const reason = connection?.revoked_at
        ? 'RELATIONSHIP_REVOKED'
        : connection?.expires_at && connection.expires_at < new Date()
          ? 'RELATIONSHIP_EXPIRED'
          : 'RELATIONSHIP_REVOKED';
      throw new ForbiddenException({
        error_code: reason,
        message: 'No active caregiver relationship with this patient.',
        details: { reason_code: reason },
      });
    }

    const permissions = Array.isArray(connection.permissions)
      ? connection.permissions
      : [];
    if (!permissions.includes(requiredPermission)) {
      throw new ForbiddenException({
        error_code: 'PERMISSION_REVOKED',
        message: `Report permission '${requiredPermission}' is not granted on this relationship.`,
        details: { requiredPermission, heldPermissions: permissions },
      });
    }

    return { patient, caregiver, connection };
  }

  /**
   * Build data attribution metadata for a report row.
   * Callers should attach this to every report record so clients can
   * distinguish self-logged vs caregiver-logged vs device-imported data.
   */
  buildAttribution({
    source,
    recordedByUserId,
    recordedAt,
    eventTime,
    syncedAt,
  }: {
    source: DataSourceType;
    recordedByUserId: string | null;
    recordedAt: Date;
    eventTime?: Date;
    syncedAt?: Date;
  }): DataAttribution {
    return {
      source,
      recordedByUserId,
      recordedAt,
      eventTime: eventTime ?? recordedAt,
      syncedAt,
    };
  }

  /**
   * Filter report rows to only include those the actor is authorized to see.
   * Used as a defense-in-depth layer on top of controller authorization.
   */
  filterBySourceAttribution<T extends DataAttribution & { id: string }>(
    rows: T[],
    actorUserId: string,
    allowSources: DataSourceType[] = ['patient', 'caregiver', 'device', 'imported'],
  ): T[] {
    return rows.filter((row) => {
      // Always allow patient's own data
      if (row.recordedByUserId === actorUserId) return true;
      // Allow sources explicitly permitted
      if (allowSources.includes(row.source)) return true;
      return false;
    });
  }
}
