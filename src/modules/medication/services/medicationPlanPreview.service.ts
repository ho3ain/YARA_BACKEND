import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ReminderScheduleUtil,
} from '../../reminder-core/utils/reminderSchedule.util';
import {
  PreviewMedicationPlanScheduleDto,
  assertValidDose,
} from '../dto/preview-medication-plan-schedule.dto';
import {
  buildMedicationReminderSchedule,
} from '../contracts/medication-plan-reminder.mapper';

export interface ScheduledDosePreview {
  /** 1-based position in the returned list. */
  sequence: number;
  /** Authoritative UTC instant (ISO-8601). */
  due_at: string;
  /** Same instant rendered in the patient's timezone (ISO-8601, offset). */
  local_at: string;
  /** Local wall-clock time 'HH:mm:ss'. */
  local_time: string;
  /** Local calendar date 'YYYY-MM-DD'. */
  local_date: string;
  /** ISO weekday 1-7 (Mon=1). */
  weekday: number;
  timezone: string;
  /** Dose string as submitted (e.g. "2 قرص"), if any. */
  dose?: string | null;
}

/**
 * Authoritative "next doses" preview.
 *
 * Computes the next occurrences with the EXACT same pipeline used for real
 * generation: buildMedicationReminderSchedule (validation + mapping) ->
 * ReminderScheduleUtil.generateOccurrences -> patient timezone. There is no
 * separate preview algorithm.
 */
@Injectable()
export class MedicationPlanPreviewService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
  ) {}

  async preview(
    patientId: string,
    dto: PreviewMedicationPlanScheduleDto,
    count = 5,
  ): Promise<{ timezone: string; doses: ScheduledDosePreview[] }> {
    assertValidDose(dto);

    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'timezone'],
    });
    const timezone =
      patient?.timezone?.trim() || 'Asia/Tehran';

    const schedule = buildMedicationReminderSchedule({
      plan_type: dto.plan_type,
      frequency_count: dto.frequency_count ?? null,
      frequency_unit: dto.frequency_unit ?? null,
      specific_days: dto.specific_days ?? null,
      time_of_day: dto.time_of_day ?? null,
      weekend_days: dto.weekend_days ?? null,
      weekend_time_of_day: dto.weekend_time_of_day ?? null,
      cycle_on_days: dto.cycle_on_days ?? null,
      cycle_off_days: dto.cycle_off_days ?? null,
      start_date: dto.start_date ? dto.start_date.slice(0, 10) : undefined,
      end_date: dto.end_date ? dto.end_date.slice(0, 10) : null,
      quantity_per_dose: dto.quantity_per_dose ?? null,
    });

    // Same horizon policy as createReminder: from now, 30-day window is the
    // generation unit; the preview simply takes the first N.
    const now = new Date();
    const horizon = DateTime.fromJSDate(now).plus({ days: 365 });
    const times = ReminderScheduleUtil.generateOccurrences(
      schedule,
      timezone,
      now,
      horizon.toJSDate(),
    );

    const doses: ScheduledDosePreview[] = times.slice(0, count).map(
      (due, index) => {
        const local = DateTime.fromJSDate(due).setZone(timezone);
        return {
          sequence: index + 1,
          due_at: due.toISOString(),
          local_at: local.toISO() as string,
          local_time: local.toFormat('HH:mm:ss'),
          local_date: local.toFormat('yyyy-MM-dd'),
          weekday: local.weekday,
          timezone,
          dose: dto.quantity_per_dose ?? null,
        };
      },
    );

    return { timezone, doses };
  }
}
