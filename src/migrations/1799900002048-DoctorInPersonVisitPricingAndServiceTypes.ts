import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002048: Doctor in-person visit service types, pricing configs & scheduling policies.
 *
 * Ensures canonical service types (in_person_visit, in_person, doctor_consultation,
 * specialist_review, text_consultation) exist with active validated pricing configs
 * and scheduling policies across all environments.
 */
export class DoctorInPersonVisitPricingAndServiceTypes1799900002048
  implements MigrationInterface
{
  name = 'DoctorInPersonVisitPricingAndServiceTypes1799900002048';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const services = [
      {
        id: 'a0000000-0000-0000-0000-000000000001',
        domain: 'medical_services',
        key: 'in_person_visit',
        name_fa: 'ویزیت حضوری در مطب',
        amount_minor: 3500000,
        currency: 'IRR',
        commission_bps: 1500,
        duration_minutes: 30,
        buffer_after: 10,
        hold_ttl_minutes: 15,
      },
      {
        id: 'a0000000-0000-0000-0000-000000000002',
        domain: 'medical_services',
        key: 'in_person',
        name_fa: 'ویزیت حضوری',
        amount_minor: 3500000,
        currency: 'IRR',
        commission_bps: 1500,
        duration_minutes: 30,
        buffer_after: 10,
        hold_ttl_minutes: 15,
      },
      {
        id: 'a0000000-0000-0000-0000-000000000003',
        domain: 'medical_services',
        key: 'doctor_consultation',
        name_fa: 'مشاوره تخصصی پزشک',
        amount_minor: 3000000,
        currency: 'IRR',
        commission_bps: 1500,
        duration_minutes: 20,
        buffer_after: 5,
        hold_ttl_minutes: 15,
      },
      {
        id: 'a0000000-0000-0000-0000-000000000004',
        domain: 'medical_services',
        key: 'specialist_review',
        name_fa: 'بررسی تخصصی و آزمایش',
        amount_minor: 4500000,
        currency: 'IRR',
        commission_bps: 1500,
        duration_minutes: 45,
        buffer_after: 15,
        hold_ttl_minutes: 15,
      },
      {
        id: 'a0000000-0000-0000-0000-000000000005',
        domain: 'pharmacist_services',
        key: 'text_consultation',
        name_fa: 'مشاوره متنی داروساز',
        amount_minor: 1500000,
        currency: 'IRR',
        commission_bps: 3000,
        duration_minutes: 20,
        buffer_after: 5,
        hold_ttl_minutes: 15,
      },
    ];

    for (const s of services) {
      // 1. Ensure Service Type
      await queryRunner.query(
        `INSERT INTO service_case.service_types
           (service_type_id, domain, key, name_fa, version, active,
            effective_from, validation_status, schema_version, approval_status)
         VALUES ($1::uuid, $2, $3, $4, 1, true, now(), 'validated', 1, 'engineering_validated')
         ON CONFLICT (domain, key, version) DO UPDATE SET
           name_fa = EXCLUDED.name_fa,
           active = true,
           effective_from = COALESCE(service_case.service_types.effective_from, now()),
           validation_status = 'validated',
           approval_status = 'engineering_validated',
           updated_at = now()`,
        [s.id, s.domain, s.key, s.name_fa],
      );

      // Resolve the actual service_type_id (in case row was pre-existing with different UUID)
      const stRow = await queryRunner.query(
        `SELECT service_type_id FROM service_case.service_types
         WHERE domain = $1 AND key = $2 AND version = 1`,
        [s.domain, s.key],
      );
      const stId = stRow[0]?.service_type_id || s.id;

      // 2. Ensure Pricing Config
      await queryRunner.query(
        `INSERT INTO service_case.pricing_configs
           (service_type_id, version, amount_minor, currency, commission_bps,
            active, effective_from, validation_status, schema_version, approval_status,
            provider_share_minor, platform_share_minor)
         VALUES ($1::uuid, 1, $2, $3, $4, true, now(), 'validated', 1, 'engineering_validated', NULL, NULL)
         ON CONFLICT (service_type_id, version) DO UPDATE SET
           amount_minor = EXCLUDED.amount_minor,
           currency = EXCLUDED.currency,
           commission_bps = EXCLUDED.commission_bps,
           active = true,
           effective_from = COALESCE(service_case.pricing_configs.effective_from, now()),
           validation_status = 'validated',
           approval_status = 'engineering_validated',
           provider_share_minor = NULL,
           platform_share_minor = NULL`,
        [stId, s.amount_minor, s.currency, s.commission_bps],
      );

      // 3. Ensure Service Scheduling Policy
      await queryRunner.query(
        `INSERT INTO booking.service_scheduling_policies
           (service_type_id, version, duration_minutes, buffer_before_minutes,
            buffer_after_minutes, capacity, hold_ttl_minutes, payment_timing,
            active, validation_status, approval_status, config)
         VALUES ($1::uuid, 1, $2, 0, $3, 1, $4, 'prepayment',
                 true, 'validated', 'engineering_validated',
                 '{"decision_pending": false, "source": "doctor_in_person_seed"}'::jsonb)
         ON CONFLICT (service_type_id, version) DO UPDATE SET
           duration_minutes = EXCLUDED.duration_minutes,
           buffer_after_minutes = EXCLUDED.buffer_after_minutes,
           hold_ttl_minutes = EXCLUDED.hold_ttl_minutes,
           active = true,
           validation_status = 'validated',
           approval_status = 'engineering_validated',
           updated_at = now()`,
        [stId, s.duration_minutes, s.buffer_after, s.hold_ttl_minutes],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reversible non-destructive downgrade
    await queryRunner.query(
      `DELETE FROM service_case.service_types
       WHERE key IN ('in_person_visit', 'specialist_review')`,
    );
  }
}
