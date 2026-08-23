import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';

import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

@Injectable()
export class MedicationMissedDoseService {
  private readonly logger = new Logger(MedicationMissedDoseService.name);

  constructor(
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeRepo: Repository<MedicationIntakeLog>,

    private readonly reminderCore: ReminderCoreService,
  ) {}

  async detectMissedDoses() {
    const now = new Date();

    const missed = await this.intakeRepo.find({
      where: {
        status: MedicationIntakeStatus.MISSED,
        expected_at: LessThan(now),
      },
      relations: ['patient_medication'],
    });

    for (const log of missed) {
      try {
        const activeReminder = await this.reminderCore.findActiveReminder(
          'missed_dose',
          log.log_id,
        );

        if (activeReminder) {
          continue;
        }

        await this.reminderCore.createReminder({
          patient_id: log.patient_medication.patient_id,
          entity_type: 'missed_dose',
          entity_id: log.log_id,
          timezone: 'UTC',
          schedule_config: {
            type: 'once',
          },
        });
      } catch (error) {
        this.logger.error(
          `Failed to create missed-dose reminder for log ${log.log_id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }
}
