import { Injectable } from '@nestjs/common';

@Injectable()
export class MedicalGuidelineService {
  bloodPressure(sys: number, dia: number) {
    if (sys >= 180 || dia >= 120)
      return {
        level: 'CRITICAL',
        guideline: 'Immediate medical attention required',
      };

    if (sys >= 140 || dia >= 90)
      return {
        level: 'HIGH',
        guideline: 'Consult physician and monitor daily',
      };

    if (sys >= 130 || dia >= 85)
      return {
        level: 'ELEVATED',
        guideline: 'Lifestyle modification recommended',
      };

    return { level: 'NORMAL', guideline: 'Maintain healthy lifestyle' };
  }

  glucose(value: number) {
    if (value >= 250)
      return { level: 'CRITICAL', guideline: 'Risk of hyperglycemia crisis' };

    if (value >= 180)
      return { level: 'HIGH', guideline: 'Check insulin or diet plan' };

    if (value < 70) return { level: 'LOW', guideline: 'Possible hypoglycemia' };

    return { level: 'NORMAL', guideline: 'Within acceptable range' };
  }
}
