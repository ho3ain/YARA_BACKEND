import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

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
  @Transform(({ value }) =>
    !value || value === 'undefined' || value === ':value' || value === 'null'
      ? undefined
      : value,
  )
  @IsUUID()
  patient_id?: string;

  @ApiProperty({
    description:
      'WHY this health view is needed. Mandatory for L2+ (sensitive) reads by professionals; recorded in the view audit.',
    example: 'Reviewing measurements for the ongoing treatment plan',
    required: false,
    maxLength: 200,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  access_reason?: string;
}
