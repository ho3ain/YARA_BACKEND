import { IsArray, IsString, ArrayNotEmpty } from 'class-validator';

export class UpdatePatientCaregiverPermissionsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  permissions: string[];
}
