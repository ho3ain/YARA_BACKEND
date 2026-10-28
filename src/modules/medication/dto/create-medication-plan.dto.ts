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
  IsUUID,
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

function transformPlanType({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationPlanType(input) ?? input;
}

function transformIntervalUnit({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationIntervalUnit(input) ?? input;
}

export class CreateMedicationPlanDto {
  @ApiProperty({
    description:
      'Stable client-generated identity for an offline-first creation. Replaying the same client_id for the same PatientMedication returns the original plan instead of creating a duplicate.',
    example: '550e8400-e29b-41d4-a716-446655440002',
    format: 'uuid',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  client_id?: string;

  @ApiProperty({
    description: 'The PatientMedication this plan belongs to',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_medication_id: string;

  @ApiProperty({
    description: 'Plan start date (ISO-8601 date string)',
    example: '2026-01-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;

  @ApiProperty({
    description:
      'Plan end date (ISO-8601 date string). On update, null explicitly clears a previously bounded plan.',
    example: '2026-07-15',
    required: false,
    nullable: true,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  end_date?: string | null;

  @ApiProperty({
    description: 'Type of medication plan schedule',
    enum: MedicationPlanType,
    example: MedicationPlanType.ONCE_DAILY,
  })
  @Transform(transformPlanType)
  @IsEnum(MedicationPlanType)
  plan_type: MedicationPlanType;

  @ApiProperty({
    description:
      'Frequency count (e.g. 3 for "3 times per day", or 4 for "every 4 hours")',
    example: 3,
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  frequency_count?: number;

  @ApiProperty({
    description: 'Frequency unit',
    enum: MedicationIntervalUnit,
    example: MedicationIntervalUnit.DAY,
    required: false,
  })
  @IsOptional()
  @Transform(transformIntervalUnit)
  @IsEnum(MedicationIntervalUnit)
  frequency_unit?: MedicationIntervalUnit;

  @ApiProperty({
    description: 'Specific days of the week (for WEEKLY_DAYS plan type)',
    example: ['MON', 'WED', 'FRI'],
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specific_days?: string[];

  @ApiProperty({
    description: 'Time of day in HH:mm format (24-hour)',
    example: ['08:00', '14:00', '20:00'],
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  time_of_day?: string[];

  @ApiProperty({
    description:
      'Patient-configured weekend weekdays as ISO strings 1..7. Must be sent with weekend_time_of_day; null clears the override on update.',
    example: ['5'],
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  weekend_days?: string[] | null;

  @ApiProperty({
    description:
      'Explicit HH:mm times used instead of time_of_day on weekend_days. Supported for daily, specific-days and cyclic plans; rejected for interval and as-needed plans.',
    example: ['10:00'],
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  weekend_time_of_day?: string[] | null;

  @ApiProperty({
    description:
      'Cycle on days (CYCLIC only; independently configured, no fixed cycle total)',
    example: 21,
    required: false,
    minimum: 1,
    maximum: CYCLIC_PHASE_MAX_DAYS,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CYCLIC_PHASE_MAX_DAYS)
  cycle_on_days?: number;

  @ApiProperty({
    description:
      'Cycle off days (CYCLIC only; independently configured, no fixed cycle total)',
    example: 7,
    required: false,
    minimum: 1,
    maximum: CYCLIC_PHASE_MAX_DAYS,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CYCLIC_PHASE_MAX_DAYS)
  cycle_off_days?: number;

  @ApiProperty({
    description:
      'Condition for taking medication (e.g. "when blood sugar > 180")',
    example: 'when blood sugar > 180',
    required: false,
  })
  @IsOptional()
  @IsString()
  condition?: string;

  @ApiProperty({
    description: 'Quantity per dose (e.g. "1 tablet", "5ml")',
    example: '1 tablet',
    required: false,
  })
  @IsOptional()
  @IsString()
  quantity_per_dose?: string;
}
