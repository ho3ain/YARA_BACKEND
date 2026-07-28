import { IsUUID } from 'class-validator';

export class PatientMedicationIdParamDto {
  @IsUUID()
  patientMedicationId: string; // از route
}
