import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementAnomalyService {
  detect(values: number[]) {
    if (values.length < 6) return false;

    const avg = values.reduce((a, b) => a + b, 0) / values.length;

    const variance =
      values.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / values.length;

    const std = Math.sqrt(variance);

    const latest = values[values.length - 1];

    return Math.abs(latest - avg) > std * 2;
  }
}
