import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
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

  @ApiProperty({
    description:
      'The state of the condition (CATALOG, PREFER_NOT_TO_SAY, OTHER)',
    example: 'CATALOG',
    required: false,
    enum: ['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER'],
  })
  @IsOptional()
  @IsIn(['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER'])
  condition_state?: 'CATALOG' | 'PREFER_NOT_TO_SAY' | 'OTHER';

  @ApiProperty({
    description: 'Condition ID if state is CATALOG',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  condition_id?: string;

  @ApiProperty({
    description: 'Custom condition description if state is OTHER',
    required: false,
  })
  @IsOptional()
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
  @ValidateIf((o: UpdatePatientMedicationDto) => o.intake_advice !== null)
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
  })
  @IsOptional()
  @IsBoolean()
  critical_reminder_enabled?: boolean;

  @ApiProperty({
    description:
      'Optimistic concurrency guard: the updated_at value the client last saw. A stale value is rejected with 409 instead of overwriting a newer server version.',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  expected_updated_at?: string;
}
