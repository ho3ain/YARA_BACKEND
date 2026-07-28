export class CreateSymptomLogDto {
  plan_id: string;
  profile_id: string;

  mood_score?: number;
  note?: string;

  items: {
    symptom_id: string;
    severity: number;
  }[];
}
