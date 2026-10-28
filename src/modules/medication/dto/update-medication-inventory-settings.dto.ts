import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  Min,
} from 'class-validator';

export class UpdateMedicationInventorySettingsDto {
  @ApiProperty({
    description: 'Whole-unit count at or below which stock is considered low.',
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  refill_threshold?: number;

  @ApiProperty({
    description:
      'Whether crossing the threshold may create a low-stock reminder. Turning it off cancels an active refill reminder but keeps inventory tracking.',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  refill_reminder_enabled?: boolean;

  @ApiProperty({
    description:
      'Optimistic concurrency guard: the inventory updated_at value the client last saw. A stale value is rejected with 409.',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  expected_updated_at?: string;
}
