import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { ReminderEntityType } from '../enums/reminder-entity-type.enum';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';

/**
 * Response contracts for the FEAT-001 reminder endpoints (API-001 §4).
 *
 * These classes are documentation only: they describe the payloads the
 * services already return (TypeORM entities plus, for today/history, the
 * medication-presentation hydration in `attachMedicationPresentation`).
 * They are never used for validation or serialization, so adding them
 * changes no runtime behaviour.
 *
 * Internal dispatch columns on the occurrence (`claim_token`, `claimed_at`,
 * `dispatched_at`, `delivery_failed_at`) are returned by the entity today
 * but are NON-CONTRACTUAL (API-001 §8 Q3): documented here only to be
 * marked as such, and may be removed in a later changelogged change.
 * Clients must not read them.
 */

/** Medication presentation hydrated onto `reminder` for today/history rows. */
export class ReminderPatientMedicationPresentationDto {
  @ApiProperty({ format: 'uuid' })
  patient_medication_id!: string;

  @ApiProperty({ nullable: true })
  custom_name!: string | null;

  @ApiProperty({ nullable: true })
  appearance_icon!: string | null;

  @ApiProperty({ nullable: true })
  appearance_color!: string | null;
}

/** Catalog medication resolved for `reminder.entity.medication` (today/history). */
export class ReminderCatalogMedicationPresentationDto {
  @ApiProperty({ nullable: true })
  name!: string | null;

  @ApiProperty({ nullable: true })
  generic_name!: string | null;

  @ApiProperty({ nullable: true })
  dosage_form!: string | null;
}

/**
 * Dynamically merged `reminder.entity` presentation object. Only present on
 * today/history occurrences for medication reminders when hydration
 * succeeds; free-form (`additionalProperties`) because the merge spreads
 * pre-existing entity payload data.
 */
export class ReminderEntityPresentationDto {
  @ApiPropertyOptional()
  custom_name?: string;

  @ApiPropertyOptional()
  appearance_icon?: string;

  @ApiPropertyOptional()
  appearance_color?: string;

  @ApiPropertyOptional({
    type: ReminderPatientMedicationPresentationDto,
  })
  patient_medication?: ReminderPatientMedicationPresentationDto;

  @ApiPropertyOptional({
    type: ReminderCatalogMedicationPresentationDto,
  })
  medication?: ReminderCatalogMedicationPresentationDto;
}

/** Public shape of a `reminder` row (entity `src/entities/reminder/reminder.entity.ts`). */
export class ReminderResponseDto {
  @ApiProperty({ format: 'uuid' })
  reminder_id!: string;

  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description:
      'Canonical patient subject. Nullable only for legacy rows; FEAT-001 responses resolve it from the actor.',
  })
  patient_id!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  created_by_user_id!: string | null;

  @ApiProperty({
    format: 'uuid',
    nullable: true,
    deprecated: true,
    description: 'Legacy owner field retained for backfill only.',
  })
  user_id!: string | null;

  @ApiProperty({ enum: ReminderEntityType })
  entity_type!: ReminderEntityType;

  @ApiProperty({ format: 'uuid' })
  entity_id!: string;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    description:
      'Canonical schedule configuration (REM-004 contract; normalized on write).',
  })
  schedule_config!: Record<string, unknown>;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    nullable: true,
    description:
      'Free-form metadata. On today/history medication rows it is merged with `medication_name`, `patient_medication_id` and appearance fields when hydration succeeds.',
  })
  metadata!: Record<string, unknown> | null;

  @ApiProperty({ format: 'date-time', nullable: true })
  next_trigger_at!: string | null;

  @ApiProperty({
    deprecated: true,
    description:
      'Deprecated mirror of `status` (`active` ⇄ true). Kept for legacy consumers.',
  })
  is_active!: boolean;

  @ApiProperty({ enum: ReminderStatus })
  status!: ReminderStatus;

  @ApiProperty({ example: 'Asia/Tehran' })
  timezone!: string;

  @ApiProperty({ format: 'date-time', nullable: true })
  last_triggered_at!: string | null;

  @ApiProperty({ type: Number })
  execution_count!: number;

  @ApiProperty({ format: 'date-time' })
  created_at!: string;

  @ApiProperty({ format: 'date-time' })
  updated_at!: string;

  @ApiPropertyOptional({
    type: ReminderPatientMedicationPresentationDto,
    description:
      'Only on today/history medication occurrences, when medication presentation hydration succeeds.',
  })
  patient_medication?: ReminderPatientMedicationPresentationDto;

  @ApiPropertyOptional({
    type: ReminderEntityPresentationDto,
    description:
      'Only on today/history medication occurrences, when medication presentation hydration succeeds.',
  })
  entity?: ReminderEntityPresentationDto;
}

/**
 * Public shape of a reminder occurrence (entity
 * `src/entities/reminder/reminder-occurrence.entity.ts`) with its joined
 * `reminder`. Returned (single) by complete/skip/undo/update and (array)
 * by today/history.
 *
 * `status` is the lowercase backend enum. Effective display time is
 * `override_time ?? due_at` (selection and ordering use that COALESCE).
 */
export class ReminderOccurrenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  occurrence_id!: string;

  @ApiProperty({ format: 'uuid' })
  reminder_id!: string;

  @ApiProperty({ format: 'uuid' })
  patient_id!: string;

  @ApiProperty({ format: 'date-time' })
  due_at!: string;

  @ApiProperty({ enum: ReminderOccurrenceStatus })
  status!: ReminderOccurrenceStatus;

  @ApiProperty({ format: 'date-time', nullable: true })
  actioned_at!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  actioned_by_user_id!: string | null;

  @ApiProperty({ nullable: true })
  action_reason!: string | null;

  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description:
      'Rescheduled effective time. Clients display `override_time ?? due_at`.',
  })
  override_time!: string | null;

  @ApiProperty({ nullable: true })
  override_dose!: string | null;

  @ApiProperty({ nullable: true })
  note!: string | null;

  @ApiProperty({
    format: 'uuid',
    nullable: true,
    deprecated: true,
    description:
      'NON-CONTRACTUAL internal dispatch field (API-001 §8 Q3). Present in the payload today; clients must not read it and it may be removed without a version bump.',
  })
  claim_token!: string | null;

  @ApiProperty({
    format: 'date-time',
    nullable: true,
    deprecated: true,
    description:
      'NON-CONTRACTUAL internal dispatch field (API-001 §8 Q3). Clients must not read it.',
  })
  claimed_at!: string | null;

  @ApiProperty({
    format: 'date-time',
    nullable: true,
    deprecated: true,
    description:
      'NON-CONTRACTUAL internal dispatch field (API-001 §8 Q3). Clients must not read it.',
  })
  dispatched_at!: string | null;

  @ApiProperty({
    format: 'date-time',
    nullable: true,
    deprecated: true,
    description:
      'NON-CONTRACTUAL internal dispatch field (API-001 §8 Q3). Clients must not read it.',
  })
  delivery_failed_at!: string | null;

  @ApiProperty({ format: 'date-time' })
  created_at!: string;

  @ApiProperty({ format: 'date-time' })
  updated_at!: string;

  @ApiProperty({ type: ReminderResponseDto })
  reminder!: ReminderResponseDto;
}

/** One patient-local day of `GET /reminders/performance`. `pending` counts every status other than completed/skipped/missed (i.e. due-like rows). */
export class ReminderPerformanceDayDto {
  @ApiProperty({ format: 'date', example: '2026-01-15' })
  date!: string;

  @ApiProperty({ type: Number })
  total!: number;

  @ApiProperty({ type: Number })
  completed!: number;

  @ApiProperty({ type: Number })
  skipped!: number;

  @ApiProperty({ type: Number })
  missed!: number;

  @ApiProperty({ type: Number })
  pending!: number;

  @ApiProperty({
    type: Number,
    description:
      'completed / total * 100 for this day (0 when total is 0). Percentage points, not a 0–1 fraction.',
  })
  completionRate!: number;
}

/** `GET /reminders/streak` payload. A successful day = total>0, completed>0, missed=0, skipped=0; the current streak ends yesterday (patient-local). */
export class ReminderStreakDto {
  @ApiProperty({ type: Number })
  currentStreak!: number;

  @ApiProperty({ type: Number })
  longestStreak!: number;
}
