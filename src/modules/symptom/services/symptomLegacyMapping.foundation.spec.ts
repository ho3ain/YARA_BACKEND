import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PatientSymptom } from '../../../entities/tracking/patient-symptom.entity';
import { PatientHealthLog } from '../../../entities/tracking/patient-health-log.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { SymptomLegacyMappingService } from './symptomLegacyMapping.service';
import { SymptomFrequencyType } from '../../../entities/symptom/symptomPlan.entity';

describe('SymptomLegacyMappingService', () => {
  const buildService = (overrides: {
    legacy?: Partial<PatientSymptom> | null;
    existingLog?: SymptomLog | null;
    plan?: SymptomPlan | null;
    patient?: Patient | null;
    // reconcileHealthLogMood() loads the PatientHealthLog first and rejects an
    // unknown id, so the fixture has to be able to supply one.
    healthLog?: Partial<PatientHealthLog> | null;
  }) => {
    const legacyRepo = {
      findOne: jest.fn(async () => overrides.legacy ?? null),
    };
    const healthRepo = {
      findOne: jest.fn(async () => overrides.healthLog ?? null),
    };
    const planRepo = {
      findOne: jest.fn(async () => overrides.plan ?? null),
    };
    const logRepo = {
      findOne: jest.fn(async () => overrides.existingLog ?? null),
      create: jest.fn((value: any) => value),
      save: jest.fn(async (value: any) => ({
        log_id: 'log-mapped',
        ...value,
      })),
    };
    const patientRepo = {
      findOne: jest.fn(async () => overrides.patient ?? null),
    };
    return {
      service: new SymptomLegacyMappingService(
        legacyRepo as unknown as Repository<PatientSymptom>,
        healthRepo as unknown as Repository<PatientHealthLog>,
        planRepo as unknown as Repository<SymptomPlan>,
        logRepo as unknown as Repository<SymptomLog>,
        patientRepo as unknown as Repository<Patient>,
      ),
      logRepo,
    };
  };

  const baseLegacy = (): PatientSymptom =>
    ({
      patient_symptom_id: 'ps-1',
      patient_id: 'p1',
      symptom_name: 'Headache',
      severity: 4,
      notes: null,
      recorded_at: new Date('2026-08-20T10:00:00Z'),
    }) as unknown as PatientSymptom;

  it('quarantines rows with null severity', async () => {
    const { service } = buildService({
      legacy: { ...baseLegacy(), severity: null },
    });
    const result = await service.mapPatientSymptom('ps-1');
    expect(result.status).toBe('quarantined');
    expect(result.reason).toMatch(/null/);
  });

  it('quarantines rows with severity outside [0, 10]', async () => {
    const { service } = buildService({
      legacy: { ...baseLegacy(), severity: 15 },
    });
    const result = await service.mapPatientSymptom('ps-1');
    expect(result.status).toBe('quarantined');
    expect(result.reason).toMatch(/\[0, 10\]/);
  });

  it('is idempotent when a SymptomLog already references the legacy row', async () => {
    const { service } = buildService({
      legacy: baseLegacy(),
      existingLog: {
        log_id: 'log-already',
        plan_id: 'plan-1',
        patient_id: 'p1',
        recorded_by_user_id: 'u1',
        user_id: 'u1',
        profile_id: 'p1',
        logged_at: new Date(),
        log_day: '2026-08-20',
        timezone: 'UTC',
        mood_score: null,
        note: null,
        legacy_source: 'patient_symptom',
        legacy_source_id: 'ps-1',
        created_at: new Date(),
      } as unknown as SymptomLog,
    });
    const result = await service.mapPatientSymptom('ps-1');
    expect(result.status).toBe('ok');
    expect(result.target?.symptom_log_id).toBe('log-already');
  });

  it('quarantines when no SymptomPlan references the legacy row', async () => {
    const { service } = buildService({
      legacy: baseLegacy(),
      plan: null,
      patient: { patient_id: 'p1', user_id: 'u1' } as unknown as Patient,
    });
    const result = await service.mapPatientSymptom('ps-1');
    expect(result.status).toBe('quarantined');
    expect(result.reason).toMatch(/SymptomPlan/);
  });

  it('maps a valid legacy row to a new SymptomLog with provenance', async () => {
    const { service, logRepo } = buildService({
      legacy: baseLegacy(),
      plan: {
        plan_id: 'plan-1',
        patient_id: 'p1',
        created_by_user_id: 'u1',
        user_id: 'u1',
        profile_id: 'p1',
        frequency_type: SymptomFrequencyType.DAILY,
        frequency_config: null,
        default_baseline: null,
        cycle_on_days: null,
        cycle_off_days: null,
        timezone: 'UTC',
        active: true,
        start_date: '2026-08-20',
        end_date: null,
        legacy_source: 'patient_symptom',
        legacy_source_id: 'ps-1',
        created_at: new Date(),
        updated_at: new Date(),
      } as unknown as SymptomPlan,
      patient: { patient_id: 'p1', user_id: 'u1' } as unknown as Patient,
    });
    const result = await service.mapPatientSymptom('ps-1');
    expect(result.status).toBe('ok');
    expect(result.target?.symptom_log_id).toBe('log-mapped');
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        legacy_source: 'patient_symptom',
        legacy_source_id: 'ps-1',
      }),
    );
  });

  it('quarantines PatientHealthLog.mood that is a free-text label', async () => {
    const { service } = buildService({
      healthLog: { health_log_id: 'hl-1', mood: 'good' } as Partial<PatientHealthLog>,
    });
    const result = await service.reconcileHealthLogMood('hl-1');
    expect(result.status).toBe('quarantined');
    // The legacy label is never guessed into a numeric score.
    expect(result.mood_score).toBeNull();
    expect(result.reason).toMatch(/cannot be deterministically mapped/);
  });

  it('quarantines an unmappable mood label rather than inventing a score', async () => {
    for (const mood of ['bad', 'okay', 'خیلی خوب', 'MIXED', 'n/a']) {
      const { service } = buildService({
        healthLog: { health_log_id: 'hl-1', mood } as Partial<PatientHealthLog>,
      });
      const result = await service.reconcileHealthLogMood('hl-1');
      expect({ mood, status: result.status, score: result.mood_score }).toEqual({
        mood,
        status: 'quarantined',
        score: null,
      });
    }
  });

  it('maps a genuinely absent mood to ok/null without quarantining', async () => {
    const { service } = buildService({
      healthLog: { health_log_id: 'hl-1', mood: null } as Partial<PatientHealthLog>,
    });
    const result = await service.reconcileHealthLogMood('hl-1');
    expect(result.status).toBe('ok');
    expect(result.mood_score).toBeNull();
  });

  it('rejects an unknown PatientHealthLog id instead of reporting a mapping result', async () => {
    const { service } = buildService({});
    await expect(service.reconcileHealthLogMood('missing')).rejects.toThrow(
      /PatientHealthLog missing not found/,
    );
  });
});
