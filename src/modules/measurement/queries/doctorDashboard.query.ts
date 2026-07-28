import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class DoctorDashboardQuery {
  constructor(private dataSource: DataSource) {}

  async latestMeasurements(recipientId: string) {
    return this.dataSource.query(
      `
      SELECT
      r.measurement_definition_id,
      c.component_key,
      c.normalized_value,
      r.recorded_at
      FROM measurement.records r
      JOIN measurement.record_components c
      ON c.measurement_record_id = r.id
      WHERE r.recipient_id = $1
      ORDER BY r.recorded_at DESC
      LIMIT 50
      `,
      [recipientId],
    );
  }

  async abnormalReadings(recipientId: string) {
    return this.dataSource.query(
      `
      SELECT *
      FROM measurement.record_components
      WHERE normalized_value > 180
      LIMIT 20
      `,
    );
  }
}
