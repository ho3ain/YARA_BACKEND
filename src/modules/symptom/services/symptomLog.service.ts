import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { CreateSymptomLogDto } from '../dto/createSymptomLog.dto';
import { SymptomSubjectService } from './symptomSubject.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';

const SEVERITY_MIN = 0;
const SEVERITY_MAX = 10;
const MOOD_MIN = 0;
const MOOD_MAX = 10;

@Injectable()
export class SymptomLogService {
  constructor(
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,
    private readonly dataSource: DataSource,
    private readonly subjectService: SymptomSubjectService,
  ) {}

  /**
   * Creates a SymptomLog with canonical Patient/Actor ownership and
   * timezone-aware one-log-per-day enforcement at both application and DB
   * layers.
   */
  async createLog(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: CreateSymptomLogDto,
  ): Promise<SymptomLog> {
    this.subjectService.validateLegacyProfile(patient.patient_id, dto.profile_id);

    const plan = await this.planRepo.findOne({
      where: { plan_id: dto.plan_id, active: true },
    });
    if (!plan) {
      throw new NotFoundException('Active symptom plan not found');
    }
    if (plan.patient_id !== patient.patient_id) {
      throw new BadRequestException(
        'Plan does not belong to the requested patient',
      );
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('At least one symptom item is required');
    }

    for (const item of dto.items) {
      if (
        item.severity < SEVERITY_MIN ||
        item.severity > SEVERITY_MAX ||
        !Number.isInteger(item.severity)
      ) {
        throw new BadRequestException(
          `Severity must be an integer in [${SEVERITY_MIN}, ${SEVERITY_MAX}]`,
        );
      }
    }
    if (
      dto.mood_score !== undefined &&
      dto.mood_score !== null &&
      (dto.mood_score < MOOD_MIN ||
        dto.mood_score > MOOD_MAX ||
        !Number.isInteger(dto.mood_score))
    ) {
      throw new BadRequestException(
        `Mood score must be an integer in [${MOOD_MIN}, ${MOOD_MAX}]`,
      );
    }

    const now = new Date();
    const timezone = patient.timezone ?? 'UTC';
    const logDay = this.computeLocalDay(now, timezone);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const existingToday = await queryRunner.manager.findOne(SymptomLog, {
        where: {
          patient_id: patient.patient_id,
          plan_id: dto.plan_id,
          log_day: logDay,
        },
      });
      if (existingToday) {
        throw new ConflictException(
          'A symptom log already exists for this plan on the current patient day',
        );
      }

      const savedLog = await queryRunner.manager.save(
        queryRunner.manager.create(SymptomLog, {
          plan_id: dto.plan_id,
          patient_id: patient.patient_id,
          recorded_by_user_id: actor.user_id,
          user_id: actor.user_id,
          profile_id: dto.profile_id ?? patient.patient_id,
          logged_at: now,
          log_day: logDay,
          timezone,
          mood_score: dto.mood_score ?? null,
          note: dto.note ?? null,
        }),
      );

      const itemsToCreate = dto.items.map((i) =>
        queryRunner.manager.create(SymptomLogItem, {
          log_id: savedLog.log_id,
          symptom_id: i.symptom_id,
          severity: i.severity,
        }),
      );
      await queryRunner.manager.save(SymptomLogItem, itemsToCreate);

      await queryRunner.commitTransaction();

      const fullLog = await this.logRepo.findOne({
        where: { log_id: savedLog.log_id },
        relations: ['items', 'items.symptom'],
      });
      if (!fullLog) {
        throw new InternalServerErrorException('Failed to load saved log');
      }
      return fullLog;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async getRecentLogs(patientId: string, limit = 10): Promise<SymptomLog[]> {
    return this.logRepo.find({
      where: { patient_id: patientId },
      relations: ['items', 'items.symptom'],
      order: { logged_at: 'DESC' },
      take: limit,
    });
  }

  async findById(id: string): Promise<SymptomLog | null> {
    return this.logRepo.findOne({
      where: { log_id: id },
      relations: ['items', 'items.symptom'],
    });
  }

  /**
   * Compute YYYY-MM-DD for the given instant in the IANA timezone.
   * Falls back to UTC when timezone is unknown.
   */
  private computeLocalDay(instant: Date, timezone: string): string {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return formatter.format(instant); // en-CA → YYYY-MM-DD
    } catch {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return formatter.format(instant);
    }
  }
}
