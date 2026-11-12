import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateRefillRequestDto {
  @ApiProperty({
    description: 'The PatientMedication to request a refill for',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_medication_id: string;

  @ApiProperty({
    description:
      'Optional pharmacy to route the refill to. If omitted, no specific pharmacy.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  pharmacy_id?: string;

  @ApiProperty({
    description: 'Optional note for the pharmacist',
    example: 'Please refill before Friday',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
