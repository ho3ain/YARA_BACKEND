import { Injectable, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class RlsInitializerService implements OnModuleInit {
  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    await this.dataSource.query(`
      ALTER TABLE measurement.records
      ENABLE ROW LEVEL SECURITY;
    `);

    await this.dataSource.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_policies
          WHERE policyname = 'measurement_owner_policy'
        ) THEN
          CREATE POLICY measurement_owner_policy
          ON measurement.records
          FOR ALL
          USING (
            owner_user_id = current_setting('app.user_id', true)::uuid
          )
          WITH CHECK (
            owner_user_id = current_setting('app.user_id', true)::uuid
          );
        END IF;
      END
      $$;
    `);

    await this.dataSource.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_policies
          WHERE policyname = 'caregiver_access_policy'
        ) THEN
          CREATE POLICY caregiver_access_policy
          ON measurement.records
          FOR SELECT
          USING (
            recipient_id IN (
              SELECT patient_id
              FROM user_profiles.patient_caregivers
              WHERE caregiver_id =
                current_setting('app.caregiver_id', true)::uuid
              AND deleted_at IS NULL
            )
          );
        END IF;
      END
      $$;
    `);

    console.log('✅ RLS policies ensured');
  }
}
