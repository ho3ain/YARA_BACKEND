import { Injectable } from '@nestjs/common';

@Injectable()
export class SymptomRecommendationService {
  suggest(symptomName: string, severity: number) {
    if (severity >= 8) {
      return `Your ${symptomName} level is very high. Consider consulting a healthcare professional.`;
    }

    if (severity >= 5) {
      return `Your ${symptomName} is elevated. Monitor closely and ensure proper rest.`;
    }

    return `Your ${symptomName} is currently mild. Keep tracking.`;
  }
}
