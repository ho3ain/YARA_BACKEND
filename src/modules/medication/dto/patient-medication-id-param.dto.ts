import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class PatientMedicationIdParamDto {
  @ApiProperty({
    description: 'PatientMedication ID (UUID) from URL path',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patientMedicationId: string; // از route
}
