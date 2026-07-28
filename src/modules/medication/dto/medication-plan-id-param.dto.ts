import { IsUUID } from 'class-validator';

export class MedicationPlanIdParamDto {
  @IsUUID()
  planId: string;
}
