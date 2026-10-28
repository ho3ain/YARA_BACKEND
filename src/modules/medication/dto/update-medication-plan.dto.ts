import { PartialType } from '@nestjs/mapped-types';
import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsOptional } from 'class-validator';
import { CreateMedicationPlanDto } from './create-medication-plan.dto';

export class UpdateMedicationPlanDto extends PartialType(
  CreateMedicationPlanDto,
) {
  @ApiProperty({
    description:
      'Optimistic concurrency guard: the updated_at value the client last saw. A stale value is rejected with 409 instead of overwriting a newer server schedule.',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  expected_updated_at?: string;
}
