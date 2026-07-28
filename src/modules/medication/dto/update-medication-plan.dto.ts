import { PartialType } from '@nestjs/mapped-types';
import { CreateMedicationPlanDto } from './create-medication-plan.dto';

export class UpdateMedicationPlanDto extends PartialType(
  CreateMedicationPlanDto,
) {}
