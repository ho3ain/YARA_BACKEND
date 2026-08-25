import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEnum, IsUUID } from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../enums/caregiver-permission.enum';

export class AddPatientCaregiverDto {
  @ApiProperty({
    description: 'Caregiver User ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  caregiver_id: string;

  @ApiProperty({
    description: 'Permissions granted to the caregiver',
    enum: CaregiverPermission,
    isArray: true,
    minItems: 1,
    example: [
      CaregiverPermission.VIEW_MEDICATIONS,
      CaregiverPermission.MANAGE_REMINDERS,
    ],
  })
  @Transform(({ value }) => normalizeCaregiverPermissionInput(value))
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(CaregiverPermission, { each: true })
  permissions: CaregiverPermission[];
}
