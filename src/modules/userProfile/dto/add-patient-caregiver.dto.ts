import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEnum, IsUUID } from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../enums/caregiver-permission.enum';

export class AddPatientCaregiverDto {
  @IsUUID()
  caregiver_id: string;

  @Transform(({ value }) => normalizeCaregiverPermissionInput(value))
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(CaregiverPermission, { each: true })
  permissions: CaregiverPermission[];
}
