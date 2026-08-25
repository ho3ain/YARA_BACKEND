import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/** Optional explicit Health Subject for caregiver-managed operations. */
export class PatientContextQueryDto {
  @ApiProperty({
    description:
      'Optional explicit patient ID for caregiver-managed operations. If omitted, the actor must be a self-patient.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;
}
