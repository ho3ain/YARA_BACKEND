import { Patient } from '../../../entities/user-profiles/patient.entity';

export interface CompletionRule {
  field: keyof Patient;
  weight: number;
  label: string;
}

export const PATIENT_COMPLETION_RULES: CompletionRule[] = [
  { field: 'first_name', weight: 10, label: 'First Name' },
  { field: 'last_name', weight: 10, label: 'Last Name' },
  { field: 'date_of_birth', weight: 15, label: 'Date of Birth' },
  { field: 'gender', weight: 10, label: 'Gender' },
  { field: 'profile_picture_url', weight: 10, label: 'Profile Picture' },
  { field: 'timezone', weight: 10, label: 'Timezone' },
  { field: 'preferred_language', weight: 5, label: 'Preferred Language' },
  { field: 'nickname', weight: 10, label: 'Nickname' },
  { field: 'avatar_color', weight: 10, label: 'Avatar Color' },
  { field: 'avatar_icon', weight: 10, label: 'Avatar Icon' },
];
