import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEnum } from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../enums/caregiver-permission.enum';

export class UpdatePatientCaregiverPermissionsDto {
  @ApiProperty({
    description: 'New set of permissions for the caregiver',
    enum: CaregiverPermission,
    isArray: true,
    minItems: 1,
    example: [
      CaregiverPermission.VIEW_MEDICATIONS,
      CaregiverPermission.EDIT_MEDICATIONS,
    ],
  })
  @Transform(({ value }) => normalizeCaregiverPermissionInput(value))
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(CaregiverPermission, { each: true })
  permissions: CaregiverPermission[];
}
