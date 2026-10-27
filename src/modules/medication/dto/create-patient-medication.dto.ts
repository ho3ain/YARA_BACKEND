import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';

export class CreatePatientMedicationDto {
  @ApiProperty({
    description:
      'Stable client-generated identity for an offline-first creation. Replaying the same client_id for the same patient returns the original PatientMedication instead of creating a duplicate.',
    example: '550e8400-e29b-41d4-a716-446655440001',
    format: 'uuid',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  client_id?: string;

  @ApiProperty({
    description: 'The Medication (catalog) to link to this patient',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
    required: false,
  })
  @ValidateIf(o => !o.custom_name)
  @IsUUID()
  medication_id?: string;

  @ApiProperty({
    description: 'Custom name for this patient-specific medication (overrides catalog name)',
    example: 'My morning pill',
    required: false,
  })
  @ValidateIf(o => !o.medication_id)
  @IsString()
  custom_name?: string;

  @ApiProperty({
    description: 'Whether this PatientMedication is active',
    example: true,
    required: false,
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean = true;

  @ApiProperty({
    description: 'The state of the condition (CATALOG, PREFER_NOT_TO_SAY, OTHER)',
    example: 'CATALOG',
    required: false,
    enum: ['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER'],
  })
  @IsOptional()
  @IsIn(['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER'])
  condition_state?: 'CATALOG' | 'PREFER_NOT_TO_SAY' | 'OTHER' = 'CATALOG';

  @ApiProperty({
    description: 'Condition ID if state is CATALOG',
    required: false,
  })
  @ValidateIf(o => o.condition_state === 'CATALOG')
  @IsUUID()
  condition_id?: string;

  @ApiProperty({
    description: 'Custom condition description if state is OTHER',
    required: false,
  })
  @ValidateIf(o => o.condition_state === 'OTHER')
  @IsString()
  condition_custom?: string;
}

