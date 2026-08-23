import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';

import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceQueryDto } from '../dto/adherence-query.dto';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceQueryService {
  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
  ) {}

  async getPatientAdherence(
    patientMedicationId: string,
    query: AdherenceQueryDto,
  ) {
    const page = Math.max(Number(query.page ?? 1), 1);
    const limit = Math.min(Math.max(Number(query.limit ?? 30), 1), 100);

    const where: Record<string, any> = {
      patient_medication_id: patientMedicationId,
    };

    if (query.status) {
      where.status = query.status;
    }

    if (query.from && query.to) {
      where.expected_at = Between(new Date(query.from), new Date(query.to));
    } else if (query.from) {
      where.expected_at = MoreThanOrEqual(new Date(query.from));
    } else if (query.to) {
      where.expected_at = LessThanOrEqual(new Date(query.to));
    }

    const [items, total] = await this.adherenceRepo.findAndCount({
      where,
      order: {
        expected_at: 'DESC',
      },
      skip: (page - 1) * limit,
      take: limit,
    });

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
