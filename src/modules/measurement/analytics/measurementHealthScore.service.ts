import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementHealthScoreService {
  bloodPressureScore(sys: number, dia: number) {
    if (sys >= 180 || dia >= 120) return 10;

    if (sys >= 140 || dia >= 90) return 40;

    if (sys >= 130 || dia >= 85) return 70;

    return 100;
  }

  glucoseScore(value: number) {
    if (value >= 250) return 20;

    if (value >= 180) return 50;

    if (value >= 140) return 70;

    return 100;
  }

  combine(scores: number[]) {
    if (!scores.length) return null;

    return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  }
}
