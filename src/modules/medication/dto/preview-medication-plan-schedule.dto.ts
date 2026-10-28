import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  CYCLIC_PHASE_MAX_DAYS,
  MedicationIntervalUnit,
  MedicationPlanType,
  normalizeMedicationIntervalUnit,
  normalizeMedicationPlanType,
} from '../contracts/medication-plan-schedule.contract';
import { validateDoseQuantity } from '../contracts/medication-plan-reminder.mapper';

function transformPlanType({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationPlanType(input) ?? input;
}

function transformIntervalUnit({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationIntervalUnit(input) ?? input;
}

/**
 * Schedule-preview input. Mirrors the medication plan creation schedule
 * fields EXACTLY (same validation contract) so the preview is computed by
 * the identical engine path used for real occurrence generation.
 *
 * `patient_medication_id` is intentionally absent: the preview is a pure
 * schedule computation and must not require a persisted medication.
 */
export class PreviewMedicationPlanScheduleDto {
  @ApiProperty({
    enum: MedicationPlanType,
    example: MedicationPlanType.TWICE_DAILY,
  })
  @Transform(transformPlanType)
  @IsEnum(MedicationPlanType)
  plan_type: MedicationPlanType;

  @ApiProperty({
    description: 'Interval value (INTERVAL plans only)',
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  frequency_count?: number;

  @ApiProperty({
    enum: MedicationIntervalUnit,
    required: false,
  })
  @IsOptional()
  @Transform(transformIntervalUnit)
  @IsEnum(MedicationIntervalUnit)
  frequency_unit?: MedicationIntervalUnit;

  @ApiProperty({
    description: "Weekdays as ISO numbers '1'..'7' (Mon=1) or mon..sun",
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specific_days?: string[];

  @ApiProperty({
    description: 'Wall-clock reminder times, strict HH:mm',
    example: ['09:00', '21:00'],
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, { each: true })
  time_of_day?: string[];

  @ApiProperty({
    description: "Patient-configured weekend weekdays as ISO numbers '1'..'7'",
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  weekend_days?: string[];

  @ApiProperty({
    description: 'Wall-clock times used on weekend_days, strict HH:mm',
    example: ['10:00'],
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, { each: true })
  weekend_time_of_day?: string[];

  @ApiProperty({
    description: `Cyclic medication days (1-${CYCLIC_PHASE_MAX_DAYS}; no fixed cycle total)`,
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CYCLIC_PHASE_MAX_DAYS)
  cycle_on_days?: number;

  @ApiProperty({
    description: `Cyclic stop days (1-${CYCLIC_PHASE_MAX_DAYS}; no fixed cycle total)`,
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CYCLIC_PHASE_MAX_DAYS)
  cycle_off_days?: number;

  @ApiProperty({
    description: 'Start date YYYY-MM-DD (patient local calendar date)',
    example: '2026-09-01',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;

  @ApiProperty({
    description: 'Inclusive end date YYYY-MM-DD (patient local calendar date)',
    example: '2026-09-10',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  end_date?: string;

  @ApiProperty({
    description: 'Dose per administration, e.g. 2 tablets',
    required: false,
  })
  @IsOptional()
  @IsString()
  @Length(1, 50)
  quantity_per_dose?: string;
}

export function assertValidDose(dto: PreviewMedicationPlanScheduleDto): void {
  validateDoseQuantity(dto.quantity_per_dose ?? null);
}
