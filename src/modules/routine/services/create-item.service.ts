import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineItem } from '../../../entities/routine/routine-item.entity';
import { Repository } from 'typeorm';
import { CreateItemDto } from '../dto/create-item.dto';
import { ReminderSyncService } from './reminder-sync.service';

@Injectable()
export class CreateItemService {
  constructor(
    @InjectRepository(RoutineItem)
    private itemRepo: Repository<RoutineItem>,

    private reminderSync: ReminderSyncService,
  ) {}

  async execute(blockId: string, dto: CreateItemDto) {
    const item = this.itemRepo.create({
      block_id: blockId,
      item_type: dto.item_type,
      reference_id: dto.reference_id ?? null,
      schedule_type: dto.schedule_type,
      schedule_config: dto.schedule_config,
      duration_minutes: dto.duration_minutes ?? null,
      instructions: dto.instructions ?? null,
      order_index: dto.order_index ?? 0,
    });

    const saved = await this.itemRepo.save(item);

    await this.reminderSync.syncRoutineItemReminder(saved);

    return saved;
  }
}
