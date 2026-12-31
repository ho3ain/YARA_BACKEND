import type { DataSource } from 'typeorm';

import { PricingService } from './pricing.service';

describe('PricingService — authoritative configuration', () => {
  it('does not fall back to an unrelated active pricing row', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new PricingService({ query } as unknown as DataSource);

    await expect(
      service.buildSnapshot({
        patientUserId: 'patient-1',
        providerUserId: 'provider-1',
        serviceTypeKey: 'missing_service',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('PRICING_NOT_CONFIGURED'),
    });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('st.key = $1');
    expect(sql).toContain('st.active = true');
    expect(sql).toContain("st.approval_status = 'product_approved'");
    expect(sql).toContain("pc.validation_status = 'validated'");
    expect(sql).toContain("pc.approval_status = 'product_approved'");
    expect(params[0]).toBe('missing_service');
  });

  it('matches schedule discounts in the provider timezone at UTC day boundaries', async () => {
    const query = jest.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM service_case.pricing_configs')) {
        return [{
          pricing_config_id: 'config-timezone',
          amount_minor: 100000,
          currency: 'IRR',
          commission_bps: 0,
          provider_share_minor: null,
          platform_share_minor: null,
          version: 1,
        }];
      }
      if (sql.includes('provider_availability_slots s')) {
        // 21:00 UTC is already Saturday 00:30 in Asia/Tehran.
        return [{
          starts_at: '2027-01-01T21:00:00.000Z',
          provider_timezone: 'Asia/Tehran',
        }];
      }
      if (sql.includes('schedule_discount_rules')) {
        return [{
          discount_type: 'PERCENTAGE',
          value_bps: 1000,
          amount_minor: null,
          badge_label: 'Saturday morning',
          days_of_week: [6],
          start_time: '00:00',
          end_time: '01:00',
        }];
      }
      if (sql.includes('pro_benefit_policies')) return [];
      return [];
    });
    const service = new PricingService({ query } as unknown as DataSource);

    const result = await service.buildSnapshot({
      patientUserId: 'patient-1',
      providerUserId: 'provider-1',
      serviceTypeKey: 'in_person_visit',
      slotId: 'slot-timezone',
      now: new Date('2026-12-29T00:00:00.000Z'),
    });

    expect(result.scheduleDiscountMinor).toBe(10000);
    expect(result.finalAmountMinor).toBe(90000);
    expect(result.snapshot.schedule_discount_badge).toBe('Saturday morning');
  });

  it('uses the requested service configuration without inventing an amount', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          pricing_config_id: 'config-1',
          amount_minor: 123456,
          currency: 'IRR',
          commission_bps: 1000,
          provider_share_minor: null,
          platform_share_minor: null,
          version: 2,
        },
      ])
      .mockResolvedValueOnce([]);
    const service = new PricingService({ query } as unknown as DataSource);

    const result = await service.buildSnapshot({
      patientUserId: 'patient-1',
      providerUserId: 'provider-1',
      serviceTypeKey: 'in_person_visit',
      now: new Date('2026-12-29T00:00:00.000Z'),
    });

    expect(result.baseAmountMinor).toBe(123456);
    expect(result.finalAmountMinor).toBe(123456);
    expect(result.snapshot.pricing_config_id).toBe('config-1');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('surfaces discount policy query failures instead of charging a fallback price', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          pricing_config_id: 'config-1',
          amount_minor: 100000,
          currency: 'IRR',
          commission_bps: 0,
          provider_share_minor: null,
          platform_share_minor: null,
          version: 1,
        },
      ])
      .mockResolvedValueOnce([
        {
          starts_at: '2027-01-01T21:00:00.000Z',
          provider_timezone: 'Asia/Tehran',
        },
      ])
      .mockRejectedValueOnce(new Error('schedule_discount_rules is unavailable'));
    const service = new PricingService({ query } as unknown as DataSource);

    await expect(
      service.buildSnapshot({
        patientUserId: 'patient-1',
        providerUserId: 'provider-1',
        serviceTypeKey: 'in_person_visit',
        slotId: 'slot-1',
      }),
    ).rejects.toThrow('schedule_discount_rules is unavailable');
    expect(query).toHaveBeenCalledTimes(3);
  });
});
