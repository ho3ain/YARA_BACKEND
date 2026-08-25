import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class MedicationPlanIdParamDto {
  @ApiProperty({
    description: 'Medication plan ID (UUID)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  planId: string;
}
