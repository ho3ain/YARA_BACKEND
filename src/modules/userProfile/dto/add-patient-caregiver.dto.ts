import { IsArray, IsString, IsUUID, ArrayNotEmpty } from 'class-validator';

export class AddPatientCaregiverDto {
  @IsUUID()
  caregiver_id: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  permissions: string[];
}
