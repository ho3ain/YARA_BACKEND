import { Injectable } from '@nestjs/common';

@Injectable()
export class PatientRiskTimelineService {
  buildTimeline(records: any[]) {
    return records.map((r) => ({
      timestamp: r.recorded_at,
      risk_level: this.computeRisk(r),
    }));
  }

  private computeRisk(record: any) {
    if (record.normalized_value > 180) return 'HIGH';

    if (record.normalized_value > 140) return 'ELEVATED';

    return 'NORMAL';
  }
}
