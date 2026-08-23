import { IsOptional, IsUUID } from 'class-validator';

/** Optional explicit Health Subject for caregiver-managed operations. */
export class PatientContextQueryDto {
  @IsOptional()
  @IsUUID()
  patient_id?: string;
}
