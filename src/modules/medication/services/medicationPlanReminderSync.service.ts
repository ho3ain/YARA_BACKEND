import { Injectable, Logger } from '@nestjs/common';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import {
  MedicationPlanType,
} from '../contracts/medication-plan-schedule.contract';
import {
  buildMedicationReminderSchedule,
  validateDoseQuantity,
} from '../contracts/medication-plan-reminder.mapper';
import { ReminderEntityType } from '../../reminder-core/enums/reminder-entity-type.enum';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { planDateOnly } from '../../reminder-core/utils/planDate.util';

/**
 * Bridges the persisted medication schedule (source of truth for WHAT the
 * patient takes) with the canonical reminder engine (source of truth for
 * WHEN it is reminded):
 *
 *   MedicationPlan --(this service)--> Reminder(schedule_config + timezone)
 *                                    --> ReminderOccurrences (30-day horizon)
 *                                    --> scheduler -> notifications
 *
 * Rules enforced here:
 *   - AS_NEEDED (PRN) plans never create scheduled reminders.
 *   - Re-syncing is idempotent (one active reminder per plan; occurrence
 *     inserts use the unique partial index + OR IGNORE).
 *   - Editing a plan cancels stale future occurrences and regenerates the
 *     horizon (no stale rows, no dead schedule).
 *   - Deleting/cancelling a plan cancels its reminder and future
 *     occurrences.
 */
@Injectable()
export class MedicationPlanReminderSyncService {
  private readonly logger = new Logger(
    MedicationPlanReminderSyncService.name,
  );

  constructor(private readonly reminderCore: ReminderCoreService) {}

  /**
   * Calendar date (YYYY-MM-DD) of the stored plan.start_date, verbatim.
   * A date column may be represented as a string, a UTC-midnight Date, or
   * a local-midnight Date; planDateOnly preserves the intended day for all
   * three instead of shifting local-midnight values through toISOString().
   */
  private static planStartDate(plan: MedicationPlan): string {
    return (
      planDateOnly(plan.start_date) ?? new Date().toISOString().slice(0, 10)
    );
  }

  private static planEndDate(plan: MedicationPlan): string | null {
    return planDateOnly(plan.end_date) ?? null;
  }

  /**
   * Create or update the linked Reminder for a saved medication plan and
   * (re)generate its occurrence horizon.
   */
  async sync(
    plan: MedicationPlan,
    patientId: string,
    criticalReminderEnabled = false,
  ): Promise<string | null> {
    validateDoseQuantity(plan.quantity_per_dose ?? null);

    // PRN: never enters the scheduled reminder flow.
    if (plan.plan_type === MedicationPlanType.AS_NEEDED) {
      await this.reminderCore.cancelReminderByEntity(
        ReminderEntityType.MEDICATION_PLAN,
        plan.plan_id,
      );
      this.logger.log(
        `Plan ${plan.plan_id} is AS_NEEDED; no scheduled reminder`,
      );
      return null;
    }

    const timezone = await this.reminderCore.resolvePatientTimezone(patientId);
    const schedule = buildMedicationReminderSchedule({
      plan_type: plan.plan_type,
      frequency_count: plan.frequency_count ?? null,
      frequency_unit: plan.frequency_unit ?? null,
      specific_days: plan.specific_days ?? null,
      time_of_day: plan.time_of_day ?? null,
      weekend_days: plan.weekend_days ?? null,
      weekend_time_of_day: plan.weekend_time_of_day ?? null,
      cycle_on_days: plan.cycle_on_days ?? null,
      cycle_off_days: plan.cycle_off_days ?? null,
      start_date: MedicationPlanReminderSyncService.planStartDate(plan),
      end_date: MedicationPlanReminderSyncService.planEndDate(plan),
      quantity_per_dose: plan.quantity_per_dose ?? null,
    });

    const existing = await this.reminderCore.findActiveReminder(
      ReminderEntityType.MEDICATION_PLAN,
      plan.plan_id,
    );

    const metadata = {
      quantity_per_dose: plan.quantity_per_dose ?? null,
      critical_reminder_enabled: criticalReminderEnabled === true,
    };

    if (existing) {
      await this.reminderCore.resyncSchedule(
        existing,
        schedule,
        timezone,
        new Date(),
        metadata,
      );
      return existing.reminder_id;
    }

    const created = await this.reminderCore.createReminder({
      patient_id: patientId,
      entity_type: ReminderEntityType.MEDICATION_PLAN,
      entity_id: plan.plan_id,
      schedule_config: { ...schedule } as Record<string, unknown>,
      timezone,
      metadata,
    });
    return created.reminder_id;
  }

  /**
   * Update only presentation metadata on the linked reminder. Critical
   * reminder opt-in must affect future notifications without cancelling or
   * regenerating a single medication occurrence.
   */
  async syncMetadata(
    plan: MedicationPlan,
    criticalReminderEnabled: boolean,
  ): Promise<void> {
    if (plan.plan_type === MedicationPlanType.AS_NEEDED) return;
    const existing = await this.reminderCore.findActiveReminder(
      ReminderEntityType.MEDICATION_PLAN,
      plan.plan_id,
    );
    if (!existing) return;
    await this.reminderCore.updateReminderMetadata(existing, {
      quantity_per_dose: plan.quantity_per_dose ?? null,
      critical_reminder_enabled: criticalReminderEnabled === true,
    });
  }

  /** Cancel the linked reminder + future occurrences (plan deleted). */
  async cancelForPlan(planId: string): Promise<void> {
    const cancelled = await this.reminderCore.cancelReminderByEntity(
      ReminderEntityType.MEDICATION_PLAN,
      planId,
    );
    if (cancelled) {
      this.logger.log(
        `Reminder ${cancelled.reminder_id} cancelled for deleted plan ${planId}`,
      );
    }
  }
}
