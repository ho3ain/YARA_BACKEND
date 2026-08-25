import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreatePatientMedicationDto {
  @ApiProperty({
    description: 'The Medication (catalog) to link to this patient',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  medication_id: string;

  @ApiProperty({
    description: 'Custom name for this patient-specific medication (overrides catalog name)',
    example: 'My morning pill',
    required: false,
  })
  @IsOptional()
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
}
