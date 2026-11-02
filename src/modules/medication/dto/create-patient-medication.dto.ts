import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
} from 'class-validator';

import {
  MEDICATION_APPEARANCE_ICONS,
  MEDICATION_APPEARANCE_COLORS,
} from '../contracts/medication-appearance.contract';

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
  @ValidateIf((o: CreatePatientMedicationDto) => !o.custom_name)
  @IsUUID()
  medication_id?: string;

  @ApiProperty({
    description:
      'Custom name for this patient-specific medication (overrides catalog name)',
    example: 'My morning pill',
    required: false,
  })
  @ValidateIf((o: CreatePatientMedicationDto) => !o.medication_id)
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
    description:
      'The state of the condition (CATALOG, PREFER_NOT_TO_SAY, OTHER)',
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
  @ValidateIf(
    (o: CreatePatientMedicationDto) => o.condition_state === 'CATALOG',
  )
  @IsUUID()
  condition_id?: string;

  @ApiProperty({
    description: 'Custom condition description if state is OTHER',
    required: false,
  })
  @ValidateIf((o: CreatePatientMedicationDto) => o.condition_state === 'OTHER')
  @IsString()
  condition_custom?: string;

  @ApiProperty({
    description:
      'Patient-entered intake advice for this medication. Null clears it; the server never generates medical advice.',
    required: false,
    nullable: true,
    maxLength: 2000,
  })
  @IsOptional()
  @ValidateIf((o: CreatePatientMedicationDto) => o.intake_advice !== null)
  @IsString()
  @Length(0, 2000)
  intake_advice?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    enum: MEDICATION_APPEARANCE_ICONS,
  })
  @IsOptional()
  @IsIn(MEDICATION_APPEARANCE_ICONS)
  appearance_icon?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    enum: MEDICATION_APPEARANCE_COLORS,
  })
  @IsOptional()
  @IsIn(MEDICATION_APPEARANCE_COLORS)
  appearance_color?: string | null;

  @ApiProperty({
    description:
      'Opt this medication into the high-importance critical reminder presentation. This does not bypass OS notification permissions or device policies.',
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  critical_reminder_enabled?: boolean;
}
