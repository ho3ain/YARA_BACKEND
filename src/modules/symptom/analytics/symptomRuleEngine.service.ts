import { Injectable } from '@nestjs/common';

@Injectable()
export class SymptomRuleEngineService {
  evaluateSeverityTrend(severities: number[]) {
    const highDays = severities.filter((s) => s >= 8).length;

    if (highDays >= 3) {
      return {
        risk: true,
        level: 'HIGH',
        message: 'Persistent high severity detected',
      };
    }

    return { risk: false };
  }

  evaluateMoodTrend(moods: number[]) {
    const lowMood = moods.filter((m) => m <= 2).length;

    if (lowMood >= 4) {
      return {
        risk: true,
        level: 'MEDIUM',
        message: 'Consistently low mood detected',
      };
    }

    return { risk: false };
  }
}
