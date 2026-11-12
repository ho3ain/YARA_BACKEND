import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, MoreThan, Repository } from 'typeorm';

import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Connection } from '../entities/connection.entity';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { derivePatientRef } from '../utils/patient-ref.util';

/**
 * Machine-readable code for "this patient may not be used here". Deliberately
 * ONE code for every rejection reason (unknown patient, patient without a
 * user account, no connection, revoked connection, other-org patient): the
 * 404 must not leak which of those cases occurred (existence hiding).
 */
export const PATIENT_NOT_CONNECTABLE_CODE = 'PATIENT_NOT_CONNECTABLE';

/**
 * Read-only access layer over the Phase-1 Connection Architecture
 * (Pharmacy Phase-2).
 *
 * WHY THIS EXISTS: prescription creation and the pharmacy-scoped surfaces
 * must answer one question — "does THIS pharmacy hold an ACTIVE `pharmacy`
 * connection to THIS patient?" — without importing modules that would form
 * cycles (PrescriptionModule → UserProfileModule already exists; the
 * connection membership logic must not be duplicated either). This module
 * depends on nothing but the entity repositories, so PrescriptionModule,
 * PharmacyModule and any future consumer can import it safely.
 *
 * It is NOT a parallel connection system: it reads the canonical
 * `connections` table with the canonical enums — the same rows the
 * accept/revoke machinery writes.
 *
 * ID-SPACE BRIDGE (documented invariant): prescriptions/refills carry
 * `patient_id` in the `user_profiles.patients.patient_id` space, while
 * `connections.target_person_id` carries the patient's `user_id`
 * (V1 simplification). This service is the single place that bridges the
 * two spaces via the patients table — callers never hand-map UUIDs.
 */
@Injectable()
export class PharmacyConnectionQueryService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
  ) {}

  /** patient_id → patients.user_id (null when the patient row is missing or unlinked). */
  async findPatientUserId(patientId: string): Promise<string | null> {
    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'user_id'],
    });
    return patient?.user_id ?? null;
  }

  /** True when the pharmacy holds an ACTIVE pharmacy-type connection to the person. */
  async hasActivePharmacyConnection(
    pharmacyId: string,
    patientUserId: string,
  ): Promise<boolean> {
    const count = await this.connectionRepo.count({
      where: [
        {
          pharmacy_id: pharmacyId,
          target_person_id: patientUserId,
          connection_type: ConnectionType.PHARMACY,
          status: ConnectionStatus.ACTIVE,
          revoked_at: IsNull(),
          expires_at: IsNull(),
        },
        {
          pharmacy_id: pharmacyId,
          target_person_id: patientUserId,
          connection_type: ConnectionType.PHARMACY,
          status: ConnectionStatus.ACTIVE,
          revoked_at: IsNull(),
          expires_at: MoreThan(new Date()),
        },
      ],
    });
    return count > 0;
  }

  /**
   * The Phase-2 gate for prescription creation (task §15/§16/§56):
   * the patient must exist AND be actively connected to the acting pharmacy.
   * Every failure collapses to the same 404 — an unconnected or other-org
   * patient is indistinguishable from a nonexistent one (no existence
   * leakage). Returns the bridged identity + the opaque ref on success so
   * callers can audit/display without extra queries.
   */
  async assertConnectedPatient(
    pharmacyId: string,
    patientId: string,
  ): Promise<{ patient_user_id: string; patient_ref: string }> {
    const notFound = () =>
      new NotFoundException({
        message: 'Patient not found',
        error_code: PATIENT_NOT_CONNECTABLE_CODE,
      });

    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'user_id'],
    });
    if (!patient || !patient.user_id) throw notFound();

    const connected = await this.hasActivePharmacyConnection(
      pharmacyId,
      patient.user_id,
    );
    if (!connected) throw notFound();

    return {
      patient_user_id: patient.user_id,
      patient_ref: derivePatientRef(patient.user_id),
    };
  }

  /**
   * Batch patient_id → opaque patient_ref map for list projections
   * (ONE query — never per-row, no N+1). Patients that cannot be bridged
   * are simply absent from the map; callers render an honest fallback.
   */
  async getPatientRefs(patientIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(patientIds.filter(Boolean))];
    if (!ids.length) return new Map();

    const patients = await this.patientRepo.find({
      where: { patient_id: In(ids) },
      select: ['patient_id', 'user_id'],
    });

    const refs = new Map<string, string>();
    for (const patient of patients) {
      if (patient.user_id) {
        refs.set(patient.patient_id, derivePatientRef(patient.user_id));
      }
    }
    return refs;
  }

  /**
   * Batch REVERSE bridge: connection target_person_id (a patients.user_id)
   * → patients.patient_id — the id space prescriptions/refills use. ONE
   * query; unbridgeable users are absent from the map. Used by the
   * connections projection so the Create Prescription form can select a
   * connected patient by the canonical subject id without any PII.
   */
  async getPatientIdsByUserIds(
    userIds: string[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!ids.length) return new Map();

    const patients = await this.patientRepo.find({
      where: { user_id: In(ids) },
      select: ['patient_id', 'user_id'],
    });

    const map = new Map<string, string>();
    for (const patient of patients) {
      if (patient.user_id) map.set(patient.user_id, patient.patient_id);
    }
    return map;
  }
}
