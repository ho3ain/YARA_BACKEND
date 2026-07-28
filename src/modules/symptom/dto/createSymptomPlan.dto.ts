export class CreateSymptomPlanDto {
  user_id: string;
  profile_id: string;

  frequency_type: string;
  frequency_config?: any;

  start_date: string;

  symptoms: {
    symptom_id: string;
    baseline?: number;
  }[];
}
