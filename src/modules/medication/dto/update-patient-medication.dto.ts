import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

export class UpdatePatientMedicationDto {
  @ApiProperty({
    description: 'New custom name (overrides catalog name for this patient)',
    example: 'My evening pill',
    required: false,
  })
  @IsOptional()
  @IsString()
  custom_name?: string;

  @ApiProperty({
    description: 'Whether this PatientMedication is active',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiProperty({
    description: 'Change the linked medication (catalog)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  medication_id?: string;
}
