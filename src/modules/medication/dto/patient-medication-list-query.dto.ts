import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { Transform } from 'class-transformer';

export class PatientMedicationListQueryDto {
  @ApiProperty({
    description: 'Filter by patient ID',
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
    description: 'Filter by active status',
    example: true,
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === 'true')
  @IsBoolean()
  is_active?: boolean;

  @ApiProperty({
    description: 'Filter by medication (catalog) ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  medication_id?: string;
}
