import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementMedicalRuleService {
  checkBloodPressure(sys: number, dia: number) {
    if (sys >= 180 || dia >= 120) return 'CRITICAL';

    if (sys >= 140 || dia >= 90) return 'HIGH';

    if (sys < 90 || dia < 60) return 'LOW';

    return 'NORMAL';
  }

  checkGlucose(value: number) {
    if (value >= 250) return 'CRITICAL';

    if (value >= 180) return 'HIGH';

    if (value < 70) return 'LOW';

    return 'NORMAL';
  }
}
