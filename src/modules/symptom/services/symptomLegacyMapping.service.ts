import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { PatientSymptom } from '../../../entities/tracking/patient-symptom.entity';
import { PatientHealthLog } from '../../../entities/tracking/patient-health-log.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';

/**
 * Result of a non-destructive mapping attempt.
 *
 * - `status: 'ok'`  → mapping is deterministic and ready for backfill.
 * - `status: 'quarantined'` → mapping is ambiguous; do not auto-migrate.
 */
export type MappingStatus = 'ok' | 'quarantined';

export interface SymptomLegacyMappingResult {
  status: MappingStatus;
  reason?: string;
  target?: {
    symptom_plan_id?: string;
    symptom_log_id?: string;
  };
}

/**
 * Non-destructive backfill/mapping contract between the deprecated
 * `tracking.patient_symptoms` table and the canonical Symptom domain.
 *
 * Hard rules:
 *
 * - `patient_symptoms` row is NEVER deleted.
 * - Source ID is preserved as `legacy_source = 'patient_symptom'`
 *   and `legacy_source_id = patient_symptom.patient_symptom_id`.
 * - Mapping is performed only when `severity` falls within [0, 10].
 * - When the row already has a SymptomLog with the same `legacy_source_id`,
 *   the backfill is idempotent and returns the existing target.
 *
 * `PatientHealthLog.mood` and `PatientHealthLog.sleep_quality` are
 * NOT auto-migrated. They are reconciled with the Symptom domain
 * via canonical `mood_score` (0..10) on SymptomLog; the legacy column
 * remains deprecated but present for auditability.
 */
@Injectable()
export class SymptomLegacyMappingService {
  constructor(
    @InjectRepository(PatientSymptom)
    private readonly legacySymptomRepo: Repository<PatientSymptom>,
    @InjectRepository(PatientHealthLog)
    private readonly healthLogRepo: Repository<PatientHealthLog>,
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
  ) {}

  /**
   * Maps a single PatientSymptom row into a SymptomLog.
   *
   * Quarantine conditions (returned with status='quarantined'):
   *   - severity is null or outside [0, 10]
   *   - patient has no resolvable Self Patient
   *   - canonical SymptomPlan with the same provenance is not present
   */
  async mapPatientSymptom(
    patientSymptomId: string,
  ): Promise<SymptomLegacyMappingResult> {
    const row = await this.legacySymptomRepo.findOne({
      where: { patient_symptom_id: patientSymptomId },
    });
    if (!row) {
      throw new BadRequestException(
        `PatientSymptom ${patientSymptomId} not found`,
      );
    }

    if (row.severity === null) {
      return {
        status: 'quarantined',
        reason: 'severity is null; cannot migrate without guessing baseline',
      };
    }
    if (row.severity < 0 || row.severity > 10) {
      return {
        status: 'quarantined',
        reason: `severity ${row.severity} outside canonical [0, 10]`,
      };
    }

    // Idempotency: already mapped?
    const existing = await this.logRepo.findOne({
      where: {
        legacy_source: 'patient_symptom',
        legacy_source_id: row.patient_symptom_id,
      },
    });
    if (existing) {
      return {
        status: 'ok',
        target: { symptom_log_id: existing.log_id },
      };
    }

    // Plan lookup — we map only if a Plan already references this row
    const plan = await this.planRepo.findOne({
      where: {
        legacy_source: 'patient_symptom',
        legacy_source_id: row.patient_symptom_id,
      },
    });
    if (!plan) {
      return {
        status: 'quarantined',
        reason:
          'no SymptomPlan references this PatientSymptom; create the plan first',
      };
    }

    // Patient resolution — we trust row.patient_id because it has FK
    const patient = await this.patientRepo.findOne({
      where: { patient_id: row.patient_id },
    });
    if (!patient) {
      return { status: 'quarantined', reason: 'patient not found' };
    }

    const logDay = row.recorded_at.toISOString().slice(0, 10);
    const logPayload: Partial<SymptomLog> = {
      plan_id: plan.plan_id,
      patient_id: patient.patient_id,
      recorded_by_user_id: patient.user_id ?? patient.patient_id,
      logged_at: row.recorded_at,
      log_day: logDay,
      timezone: patient.timezone ?? 'UTC',
      mood_score: null,
      note: row.notes ?? null,
      legacy_source: 'patient_symptom',
      legacy_source_id: row.patient_symptom_id,
    };
    const saved = (await this.logRepo.save(
      this.logRepo.create(logPayload),
    )) as SymptomLog;

    return { status: 'ok', target: { symptom_log_id: saved.log_id } };
  }

  /**
   * Reconcile the deprecated `PatientHealthLog.mood` column with the canonical
   * Symptom domain.
   *
   * Returns a summary of the reconciliation outcome (no destructive update).
   */
  async reconcileHealthLogMood(healthLogId: string): Promise<{
    status: MappingStatus;
    mood_score: number | null;
    reason?: string;
  }> {
    const row = await this.healthLogRepo.findOne({
      where: { health_log_id: healthLogId },
    });
    if (!row) {
      throw new BadRequestException(
        `PatientHealthLog ${healthLogId} not found`,
      );
    }
    if (row.mood === null) {
      return { status: 'ok', mood_score: null };
    }
    // Legacy `mood` is stored as a string label (e.g. "good", "bad").
    // The canonical Symptom domain uses a numeric 0..10 `mood_score`.
    // We do NOT guess a numeric value from a free-text label.
    return {
      status: 'quarantined',
      mood_score: null,
      reason:
        'PatientHealthLog.mood is a free-text label and cannot be deterministically mapped to numeric mood_score [0, 10]; canonical SymptomLog.mood_score must be authored explicitly',
    };
  }
}
