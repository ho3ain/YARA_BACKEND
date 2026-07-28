import { Injectable } from '@nestjs/common';

@Injectable()
export class SymptomAlertService {
  generateAlert(riskResult: any) {
    if (!riskResult.risk) return null;

    return {
      type: 'health_alert',
      level: riskResult.level,
      message: riskResult.message,
      created_at: new Date(),
    };
  }
}
