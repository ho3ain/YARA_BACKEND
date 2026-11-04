import { Injectable } from '@nestjs/common';

import { RlsContextService } from '../../security/services/rls-context.service';

@Injectable()
export class DoctorDashboardQuery {
  constructor(private readonly rls: RlsContextService) {}

  async latestMeasurements(recipientId: string) {
    return this.rls.withActor((manager) =>
      manager.query(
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
      ),
    );
  }

  /**
   * Abnormal readings for ONE recipient.
   *
   * The previous query ignored its `recipientId` argument and returned the
   * first 20 abnormal components of the whole table — a cross-patient read for
   * any caller. It is now bound to the requested recipient and to the same
   * RLS actor context as every other measurement read.
   */
  async abnormalReadings(recipientId: string) {
    return this.rls.withActor((manager) =>
      manager.query(
        `
      SELECT c.*
      FROM measurement.record_components c
      JOIN measurement.records r ON r.id = c.measurement_record_id
      WHERE r.recipient_id = $1
        AND c.normalized_value > 180
      LIMIT 20
      `,
        [recipientId],
      ),
    );
  }
}
