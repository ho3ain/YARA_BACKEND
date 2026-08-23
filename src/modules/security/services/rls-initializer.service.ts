import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class RlsInitializerService implements OnModuleInit {
  private readonly logger = new Logger(RlsInitializerService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    await this.dataSource.query(`
      ALTER TABLE measurement.records ENABLE ROW LEVEL SECURITY;
      ALTER TABLE measurement.record_components ENABLE ROW LEVEL SECURITY;

      DROP POLICY IF EXISTS measurement_owner_policy ON measurement.records;
      DROP POLICY IF EXISTS caregiver_access_policy ON measurement.records;
      DROP POLICY IF EXISTS measurement_patient_all_v2 ON measurement.records;
      DROP POLICY IF EXISTS measurement_caregiver_read_v2 ON measurement.records;
      DROP POLICY IF EXISTS measurement_caregiver_write_v2 ON measurement.records;
      DROP POLICY IF EXISTS measurement_component_read_v2 ON measurement.record_components;
      DROP POLICY IF EXISTS measurement_component_write_v2 ON measurement.record_components;

      CREATE POLICY measurement_patient_all_v2
      ON measurement.records
      FOR ALL
      USING (
        patient_id IN (
          SELECT patient_id FROM user_profiles.patients
          WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
      )
      WITH CHECK (
        patient_id IN (
          SELECT patient_id FROM user_profiles.patients
          WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
      );

      CREATE POLICY measurement_caregiver_read_v2
      ON measurement.records
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1
          FROM user_profiles.patient_caregivers pc
          JOIN user_profiles.caregivers c ON c.caregiver_id = pc.caregiver_id
          WHERE pc.patient_id = records.patient_id
            AND pc.deleted_at IS NULL
            AND c.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND (
              'view_measurements' = ANY(pc.permissions)
              OR 'edit_measurements' = ANY(pc.permissions)
            )
        )
      );

      CREATE POLICY measurement_caregiver_write_v2
      ON measurement.records
      FOR ALL
      USING (
        EXISTS (
          SELECT 1
          FROM user_profiles.patient_caregivers pc
          JOIN user_profiles.caregivers c ON c.caregiver_id = pc.caregiver_id
          WHERE pc.patient_id = records.patient_id
            AND pc.deleted_at IS NULL
            AND c.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND 'edit_measurements' = ANY(pc.permissions)
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM user_profiles.patient_caregivers pc
          JOIN user_profiles.caregivers c ON c.caregiver_id = pc.caregiver_id
          WHERE pc.patient_id = records.patient_id
            AND pc.deleted_at IS NULL
            AND c.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND 'edit_measurements' = ANY(pc.permissions)
        )
      );

      CREATE POLICY measurement_component_read_v2
      ON measurement.record_components
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM measurement.records r
          WHERE r.id = record_components.measurement_record_id
        )
      );

      CREATE POLICY measurement_component_write_v2
      ON measurement.record_components
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM measurement.records r
          WHERE r.id = record_components.measurement_record_id
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM measurement.records r
          WHERE r.id = record_components.measurement_record_id
        )
      );
    `);
    this.logger.log('Measurement RLS policies ensured');
  }
}
