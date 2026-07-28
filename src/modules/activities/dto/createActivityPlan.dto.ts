import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class CreateActivityPlanDto {
  user_id: string;

  profile_id: string;

  template_id?: string;

  custom_name?: string;

  frequency_type: ActivityFrequencyType;

  frequency_config?: any;
}
