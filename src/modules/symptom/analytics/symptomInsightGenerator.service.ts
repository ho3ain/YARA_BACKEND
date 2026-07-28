import { Injectable } from '@nestjs/common';

@Injectable()
export class SymptomInsightGeneratorService {
  generate(symptomA: string, symptomB: string, correlation: number) {
    if (correlation > 0.7) {
      return `${symptomA} appears strongly related to ${symptomB}.`;
    }

    if (correlation > 0.4) {
      return `${symptomA} may be moderately related to ${symptomB}.`;
    }

    return `No strong relationship detected between ${symptomA} and ${symptomB}.`;
  }
}
