import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';

import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import { AdherenceQueryDto } from '../dto/adherence-query.dto';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceQueryService {
  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeRepo: Repository<MedicationIntakeLog>,
    private readonly rls: RlsContextService,
  ) {}

  /**
   * Reported intake timeline — the exact user-recorded actions that the
   * Progress report shows.
   *
   * `medication_adherence` is only a projection and can be missing for an
   * action recorded without a `medication_plan_id`, which made the detail page
   * look empty while the same dose appeared in the Progress report. Reading
   * `medication_intake_logs` (the authoritative operational log) guarantees the
   * detail page and the Progress list agree on every recorded item.
   */
  async getPatientAdherence(
    patientMedicationId: string,
    query: AdherenceQueryDto,
  ) {
    const page = Math.max(Number(query.page ?? 1), 1);
    const limit = Math.min(Math.max(Number(query.limit ?? 30), 1), 100);

    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(MedicationIntakeLog);
      const qb = repo
        .createQueryBuilder('intake')
        .innerJoin(
          PatientMedication,
          'patient_medication',
          'patient_medication.patient_medication_id = intake.patient_medication_id',
        )
        .where('intake.patient_medication_id = :patientMedicationId', {
          patientMedicationId,
        })
        .select([
          'intake.log_id AS adherence_id',
          'intake.patient_medication_id AS patient_medication_id',
          'intake.expected_at AS expected_at',
          'intake.taken_at AS taken_at',
          'intake.created_at AS created_at',
          'COALESCE(intake.taken_at, intake.created_at) AS recorded_at',
          'intake.status AS status',
          'intake.note AS note',
          'intake.dose_taken AS dose_taken',
          'intake.scheduled_time AS scheduled_time',
          'patient_medication.appearance_icon AS appearance_icon',
          'patient_medication.appearance_color AS appearance_color',
        ]);

      if (query.status) {
        qb.andWhere('intake.status = :status', {
          status: String(query.status).trim().toUpperCase(),
        });
      }
      if (query.from && query.to) {
        qb.andWhere(
          'COALESCE(intake.taken_at, intake.created_at) BETWEEN :from AND :to',
          { from: new Date(query.from), to: new Date(query.to) },
        );
      } else if (query.from) {
        qb.andWhere('COALESCE(intake.taken_at, intake.created_at) >= :from', {
          from: new Date(query.from),
        });
      } else if (query.to) {
        qb.andWhere('COALESCE(intake.taken_at, intake.created_at) <= :to', {
          to: new Date(query.to),
        });
      }

      const total = await qb.clone().getCount();
      const rows = await qb
        .orderBy('COALESCE(intake.taken_at, intake.created_at)', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        .getRawMany();

      const items = rows.map((row: Record<string, unknown>) => ({
        adherence_id: String(row.adherence_id),
        patient_medication_id: String(row.patient_medication_id),
        expected_at: row.expected_at,
        taken_at: row.taken_at ?? null,
        created_at: row.created_at ?? null,
        recorded_at: row.recorded_at ?? row.created_at ?? row.expected_at,
        status:
          typeof row.status === 'string' ? row.status.trim().toLowerCase() : '',
        note: (row.note as string | null) ?? null,
        dose_taken: row.dose_taken == null ? null : Number(row.dose_taken),
        scheduled_time: (row.scheduled_time as string | null) ?? null,
        appearance_icon: (row.appearance_icon as string | null) ?? null,
        appearance_color: (row.appearance_color as string | null) ?? null,
      }));

      return {
        items,
        meta: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
          has_next_page: page * limit < total,
          has_previous_page: page > 1,
        },
      };
    });
  }

  async getLatestRecords(
    patientMedicationId: string,
    limit = 100,
  ): Promise<MedicationAdherence[]> {
    return this.adherenceRepo.find({
      where: {
        patient_medication_id: patientMedicationId,
      },
      order: {
        expected_at: 'DESC',
      },
      take: Math.min(limit, 500),
    });
  }

  async getRecordsBetweenDates(
    patientMedicationId: string,
    from: Date,
    to: Date,
  ): Promise<MedicationAdherence[]> {
    return this.adherenceRepo.find({
      where: {
        patient_medication_id: patientMedicationId,
        expected_at: Between(from, to),
      },
      order: {
        expected_at: 'DESC',
      },
    });
  }

  async getStatusCounts(
    patientMedicationId: string,
    from?: Date,
    to?: Date,
  ): Promise<{
    taken: number;
    missed: number;
    late: number;
    skipped: number;
    pending: number;
    total: number;
  }> {
    const qb = this.adherenceRepo
      .createQueryBuilder('adherence')
      .select('adherence.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('adherence.patient_medication_id = :patientMedicationId', {
        patientMedicationId,
      })
      .groupBy('adherence.status');

    if (from) {
      qb.andWhere('adherence.expected_at >= :from', { from });
    }

    if (to) {
      qb.andWhere('adherence.expected_at <= :to', { to });
    }

    const rows: Array<{ status: AdherenceStatus; count: string }> =
      await qb.getRawMany();

    let taken = 0;
    let missed = 0;
    let late = 0;
    let skipped = 0;
    let pending = 0;

    for (const row of rows) {
      const count = Number(row.count);

      if (row.status === AdherenceStatus.TAKEN) {
        taken = count;
      }

      if (row.status === AdherenceStatus.MISSED) {
        missed = count;
      }

      if (row.status === AdherenceStatus.LATE) {
        late = count;
      }
      if (row.status === AdherenceStatus.SKIPPED) {
        skipped = count;
      }
      if (row.status === AdherenceStatus.PENDING) {
        pending = count;
      }
    }

    return {
      taken,
      missed,
      late,
      skipped,
      pending,
      total: taken + missed + late + skipped + pending,
    };
  }
}
