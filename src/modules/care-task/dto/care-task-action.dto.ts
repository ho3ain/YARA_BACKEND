import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class AssignCareTaskDto {
  @ApiProperty({
    format: 'uuid',
    description: 'A currently authorized subject or caregiver account',
  })
  @IsUUID()
  assigned_to_user_id: string;
}

export class CompleteCareTaskDto {
  /** Deprecated; true is always rejected: confirmation must be made by the patient. */
  @ApiPropertyOptional({
    deprecated: true,
    description: 'True is rejected; use the patient-only confirmation route.',
  })
  @IsOptional()
  @IsBoolean()
  patient_confirmed?: boolean;
}

export class ConfirmCareTaskDto {
  @ApiProperty({ description: 'The patient accepts or rejects confirmation' })
  @IsBoolean()
  confirmed: boolean;
}
