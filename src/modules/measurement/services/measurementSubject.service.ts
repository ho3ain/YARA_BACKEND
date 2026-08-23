import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MeasurementRecipient } from '../../../entities/measurement/measurement-recipient.entity';

@Injectable()
export class MeasurementSubjectService {
  constructor(
    @InjectRepository(MeasurementRecipient)
    private readonly recipientRepo: Repository<MeasurementRecipient>,
  ) {}

  /** Validates legacy recipient mapping without making it a second subject. */
  async validateLegacyRecipient(
    actorUserId: string,
    patientId: string,
    recipientId?: string,
  ) {
    if (!recipientId) return null;
    const recipient = await this.recipientRepo.findOne({
      where: { id: recipientId, is_active: true },
    });
    if (!recipient)
      throw new NotFoundException('Measurement recipient not found');

    if (recipient.patient_id && recipient.patient_id !== patientId) {
      throw new BadRequestException('Recipient does not map to Patient');
    }
    if (
      !recipient.patient_id &&
      !(recipient.is_self && recipient.owner_user_id === actorUserId)
    ) {
      throw new BadRequestException(
        'Legacy recipient requires explicit Patient mapping',
      );
    }
    return recipient;
  }
}
