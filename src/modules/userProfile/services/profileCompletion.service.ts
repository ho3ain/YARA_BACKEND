import { Injectable } from '@nestjs/common';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PATIENT_COMPLETION_RULES } from '../profile-completion/profile-completion.rules';

@Injectable()
export class ProfileCompletionService {
  calculate(patient: Patient) {
    let totalWeight = 0;
    let achievedWeight = 0;

    const missingFields: string[] = [];

    for (const rule of PATIENT_COMPLETION_RULES) {
      totalWeight += rule.weight;

      const value = patient[rule.field];

      const isFilled = value !== null && value !== undefined && value !== '';

      if (isFilled) {
        achievedWeight += rule.weight;
      } else {
        missingFields.push(rule.label);
      }
    }

    const percentage = Math.round((achievedWeight / totalWeight) * 100);

    return {
      percentage,
      missingFields,
      isComplete: percentage === 100,
    };
  }
}
