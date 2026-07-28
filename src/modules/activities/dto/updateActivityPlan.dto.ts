import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class UpdateActivityPlanDto {
  frequency_type?: ActivityFrequencyType;

  frequency_config?: any;

  active?: boolean;
}
