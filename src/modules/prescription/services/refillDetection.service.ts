import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MedicationInventory } from 'src/entities/medication/medication-inventory.entity';
import { RefillRequest } from 'src/entities/medication/refill-request.entity';
import { Repository, In } from 'typeorm';
import { DetectRefillDto } from '../dto/detect-refill.dto';

@Injectable()
export class RefillDetectionService {
  constructor(
    @InjectRepository(MedicationInventory)
    private readonly inventoryRepo: Repository<MedicationInventory>,

    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
  ) {}

  async detectRefillNeeds(dto: DetectRefillDto) {
    const thresholdPercentage = dto.thresholdPercentage ?? 20;
    const thresholdCount = dto.thresholdCount ?? 5;

    const inventories = await this.inventoryRepo.find({
      relations: ['patient_medication'],
    });

    const candidates = inventories.filter((inv) => {
      const initial = Number(inv.initial_count ?? 0);
      const remaining = Number(inv.remaining_count ?? 0);
      const percent = (remaining / initial) * 100;

      return remaining <= thresholdCount || percent <= thresholdPercentage;
    });

    if (!candidates.length) return { success: true, created: 0 };

    const ids = candidates.map((i) => i.patient_medication_id);

    const existing = await this.refillRequestRepo.find({
      where: { patient_medication_id: In(ids), status: 'PENDING' },
      select: ['patient_medication_id'],
    });

    const existingSet = new Set(existing.map((r) => r.patient_medication_id));

    const refillEntities = candidates
      .filter((inv) => !existingSet.has(inv.patient_medication_id))
      .map((inv) =>
        this.refillRequestRepo.create({
          patient_id: inv.patient_medication?.patient_id,
          patient_medication_id: inv.patient_medication_id,
          pharmacy_id: null,
          status: 'PENDING',
        }),
      );

    if (!refillEntities.length) return { success: true, created: 0 };

    const result = await this.refillRequestRepo
      .createQueryBuilder()
      .insert()
      .into(RefillRequest)
      .values(refillEntities)
      .orIgnore()
      .execute();

    return { success: true, created: result.identifiers.length };
  }
}
