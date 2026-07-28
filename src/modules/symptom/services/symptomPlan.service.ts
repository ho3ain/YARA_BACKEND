import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';

import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../../entities/symptom/symptomPlanItem.entity';
import { CreateSymptomPlanDto } from '../dto/createSymptomPlan.dto';

@Injectable()
export class SymptomPlanService {
  constructor(
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateSymptomPlanDto): Promise<SymptomPlan> {
    if (!dto.symptoms || dto.symptoms.length === 0) {
      throw new BadRequestException('At least one symptom is required');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const plan = queryRunner.manager.create(SymptomPlan, {
        user_id: dto.user_id,
        profile_id: dto.profile_id,
        frequency_type: dto.frequency_type as any,
        frequency_config: dto.frequency_config ?? null,
        start_date: dto.start_date,
        active: true,
      });

      const savedPlan = await queryRunner.manager.save(plan);

      const items = dto.symptoms.map((s) =>
        queryRunner.manager.create(SymptomPlanItem, {
          plan_id: savedPlan.id,
          symptom_id: s.symptom_id,
          baseline: s.baseline ?? 0, // ✅ fixed undefined issue
        }),
      );

      await queryRunner.manager.save(SymptomPlanItem, items);

      await queryRunner.commitTransaction();

      return this.findOne(savedPlan.id);
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async findOne(id: string): Promise<SymptomPlan> {
    const plan = await this.planRepo.findOne({
      where: { id },
      relations: ['items', 'items.symptom'],
    });

    if (!plan) {
      throw new NotFoundException('Symptom Plan not found');
    }

    return plan;
  }

  async findByProfile(profile_id: string): Promise<SymptomPlan[]> {
    return this.planRepo.find({
      where: { profile_id, active: true },
      relations: ['items', 'items.symptom'],
      order: { created_at: 'DESC' },
    });
  }

  async deactivate(id: string): Promise<void> {
    const result = await this.planRepo.update(id, { active: false });

    if (result.affected === 0) {
      throw new NotFoundException('Symptom Plan not found');
    }
  }
}
