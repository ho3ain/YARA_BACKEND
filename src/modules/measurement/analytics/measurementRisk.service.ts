import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementRiskService {
  hypertensionRisk(sys: number[], dia: number[]) {
    const avgSys = sys.reduce((a, b) => a + b, 0) / sys.length;

    const avgDia = dia.reduce((a, b) => a + b, 0) / dia.length;

    if (avgSys >= 140 || avgDia >= 90) return 'HIGH_RISK';

    if (avgSys >= 130 || avgDia >= 85) return 'ELEVATED';

    return 'NORMAL';
  }

  glucoseSpike(values: number[]) {
    const latest = values[values.length - 1];

    const prev = values.slice(0, values.length - 1);

    const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length;

    if (latest > avgPrev * 1.4) return true;

    return false;
  }
}
