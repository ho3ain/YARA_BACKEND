import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementRecipient } from '../../../entities/measurement/measurement-recipient.entity';
import { CreateRecipientDto } from '../dto/create-recipient.dto';
import { UpdateRecipientDto } from '../dto/update-recipient.dto';

@Injectable()
export class MeasurementRecipientService {
  constructor(
    @InjectRepository(MeasurementRecipient)
    private repo: Repository<MeasurementRecipient>,
  ) {}

  async create(userId: string, dto: CreateRecipientDto) {
    const entity = this.repo.create({
      ...dto,
      owner_user_id: userId,
    });

    return this.repo.save(entity);
  }

  async list(userId: string) {
    return this.repo.find({
      where: {
        owner_user_id: userId,
        is_active: true,
      },
      order: { created_at: 'ASC' },
    });
  }

  async update(id: string, userId: string, dto: UpdateRecipientDto) {
    const entity = await this.repo.findOne({
      where: { id, owner_user_id: userId },
    });

    if (!entity) {
      throw new NotFoundException('Recipient not found');
    }

    Object.assign(entity, dto);

    return this.repo.save(entity);
  }
}
