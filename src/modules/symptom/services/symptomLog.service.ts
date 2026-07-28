import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, Between } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { CreateSymptomLogDto } from '../dto/createSymptomLog.dto';
import { SymptomJobType } from '../queues/symptom.queue';

@Injectable()
export class SymptomLogService {
  constructor(
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    private readonly dataSource: DataSource,
    @InjectQueue('symptom-analytics')
    private readonly queue: Queue,
  ) {}

  async create(dto: CreateSymptomLogDto): Promise<SymptomLog> {
    const plan = await this.planRepo.findOne({
      where: { id: dto.plan_id, active: true },
    });

    if (!plan) {
      throw new NotFoundException('Active symptom plan not found');
    }

    dto.items.forEach((i) => {
      if (i.severity < 0 || i.severity > 10) {
        throw new BadRequestException('Severity must be between 0 and 10');
      }
    });

    if (
      dto.mood_score !== undefined &&
      (dto.mood_score < 0 || dto.mood_score > 10)
    ) {
      throw new BadRequestException('Mood score must be between 0 and 10');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const now = new Date();

      const startOfDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
      );
      const endOfDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
      );

      const existingToday = await queryRunner.manager.findOne(SymptomLog, {
        where: {
          profile_id: dto.profile_id,
          plan_id: dto.plan_id,
          logged_at: Between(startOfDay, endOfDay),
        },
      });

      if (existingToday) {
        throw new ConflictException(
          'Log already submitted today for this plan',
        );
      }

      const logToSave = {
        plan_id: dto.plan_id,
        profile_id: dto.profile_id,
        // ✅ Convert null to undefined if it's null to match DeepPartial<number | undefined>
        mood_score: dto.mood_score ?? undefined,
        note: dto.note ?? undefined,
        logged_at: now,
      };

      // Use save with the object directly. TypeORM will create the entity.
      const savedLog = await queryRunner.manager.save(SymptomLog, logToSave);

      // Create Items
      const itemsToCreate = dto.items.map((i) =>
        queryRunner.manager.create(SymptomLogItem, {
          log_id: savedLog.id,
          symptom_id: i.symptom_id,
          severity: i.severity,
        }),
      );

      await queryRunner.manager.save(SymptomLogItem, itemsToCreate);

      await queryRunner.commitTransaction();

      this.queue
        .add(
          SymptomJobType.LOG_CREATED,
          {
            profileId: dto.profile_id,
            logId: savedLog.id,
          },
          {
            removeOnComplete: true,
            attempts: 3,
          },
        )
        .catch(() => {});

      const fullLog = await queryRunner.manager.findOne(SymptomLog, {
        where: { id: savedLog.id },
        relations: ['items', 'items.symptom'],
      });

      if (!fullLog) {
        throw new InternalServerErrorException('Failed to load saved log');
      }

      return fullLog;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      console.error(`Error creating symptom log: ${err.message}`, err);
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async getRecentLogs(profile_id: string, limit = 10): Promise<SymptomLog[]> {
    return this.dataSource.manager.find(SymptomLog, {
      where: { profile_id },
      relations: ['items', 'items.symptom'],
      order: { logged_at: 'DESC' },
      take: limit,
    });
  }
}
