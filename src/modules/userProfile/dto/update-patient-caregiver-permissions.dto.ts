import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEnum } from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../enums/caregiver-permission.enum';

export class UpdatePatientCaregiverPermissionsDto {
  @Transform(({ value }) => normalizeCaregiverPermissionInput(value))
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(CaregiverPermission, { each: true })
  permissions: CaregiverPermission[];
}
