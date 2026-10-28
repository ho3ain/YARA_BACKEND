import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';

export enum MedicationInventoryClientEventType {
  PACKAGE_ADDED = 'package_added',
  MANUAL_ADJUSTMENT = 'manual_adjustment',
}

/**
 * One offline-safe stock change.
 *
 * PACKAGE_ADDED is a positive whole-unit delta (either supplied directly or
 * as package_quantity × package_count). MANUAL_ADJUSTMENT is an explicit
 * counted target; expected_remaining_count lets the server reject a stale
 * correction with 409 instead of silently overwriting newer stock.
 */
export class ApplyMedicationInventoryEventDto {
  @ApiProperty({
    description:
      'Stable client-generated event identity. Replaying it for the same inventory returns the original event and never applies the delta twice.',
    format: 'uuid',
  })
  @IsUUID()
  client_event_id: string;

  @ApiProperty({ enum: MedicationInventoryClientEventType })
  @IsEnum(MedicationInventoryClientEventType)
  event_type: MedicationInventoryClientEventType;

  @ApiProperty({
    description: 'Positive whole-unit delta for PACKAGE_ADDED.',
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  quantity_delta?: number;

  @ApiProperty({
    description: 'Whole units in one newly added package.',
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  package_quantity?: number;

  @ApiProperty({
    description: 'Number of identical packages added.',
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  package_count?: number;

  @ApiProperty({
    description: 'Counted remaining whole units for MANUAL_ADJUSTMENT.',
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  target_remaining_count?: number;

  @ApiProperty({
    description:
      'Remaining count the manual correction was based on. A mismatch is a 409 conflict.',
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  expected_remaining_count?: number;

  @ApiProperty({
    description: 'Optional short patient-entered reason for the change.',
    required: false,
    nullable: true,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  note?: string | null;
}
