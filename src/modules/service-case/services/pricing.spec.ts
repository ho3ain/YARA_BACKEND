import { ServiceUnavailableException } from '@nestjs/common';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CatalogAdminService } from './catalog-admin.service';
import { PolicyRegistryService } from './policy-registry.service';
import { ServiceCatalogService, calculateSplit } from './pricing.service';
import { createInMemoryHarness } from '../testing/in-memory-data-source';

const actor: AuthenticatedUser = {
  sub: 'admin-1',
  user_id: 'admin-1',
  role: UserRole.ADMIN,
  permissions: ['service_case.catalog.manage'],
};

describe('Pricing / commission / immutable price snapshot', () => {
  it('splits the exact minor-unit amount with basis-point commission', () => {
    expect(calculateSplit(100000, 1500)).toEqual({
      commission_minor: 15000,
      provider_share_minor: 85000,
    });
    expect(calculateSplit(999, 250)).toEqual({
      commission_minor: 24,
      provider_share_minor: 975,
    });
    expect(calculateSplit(100, 10000).provider_share_minor).toBe(0);
    expect(calculateSplit(100, 0).commission_minor).toBe(0);
  });

  it('fails closed when no approved active tariff exists', async () => {
    const harness = createInMemoryHarness();
    const service = new ServiceCatalogService();
    await expect(
      service.activePricing(harness.manager, 'type-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      service.activeSla(harness.manager, 'type-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.safetyPolicy(harness.manager)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('captures a complete immutable snapshot and never re-reads the tariff later', async () => {
    const harness = createInMemoryHarness();
    const service = new ServiceCatalogService();
    harness.add('PricingConfig', {
      pricing_config_id: 'price-1',
      service_type_id: 'type-1',
      version: 1,
      amount_minor: 250000,
      currency: 'IRR',
      commission_bps: 1200,
      active: true,
    });
    const pricing = await service.activePricing(harness.manager, 'type-1');
    const snapshot = service.buildSnapshot(
      pricing,
      new Date('2026-11-06T00:00:00Z'),
    );
    expect(snapshot).toMatchObject({
      pricing_config_id: 'price-1',
      pricing_version: 1,
      amount_minor: 250000,
      currency: 'IRR',
      commission_bps: 1200,
      commission_minor: 30000,
      provider_share_minor: 220000,
    });
    pricing.amount_minor = 999999;
    expect(snapshot.amount_minor).toBe(250000);
  });

  it('versions a new tariff and deactivates the previous one (old cases keep their snapshot)', async () => {
    const harness = createInMemoryHarness();
    harness.add('PricingConfig', {
      pricing_config_id: 'price-1',
      service_type_id: 'type-1',
      version: 1,
      amount_minor: 1000,
      currency: 'IRR',
      commission_bps: 1000,
      active: true,
    });
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const audit = { log: auditLog } as unknown as AuditService;
    const rls = {
      withService: (
        service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void service;
        return work(harness.manager);
      },
      withAdmin: (
        actor: unknown,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void actor;
        return work(harness.manager);
      },
    } as unknown as RlsContextService;
    const admin = new CatalogAdminService(
      harness.dataSource,
      audit,
      rls,
      new PolicyRegistryService(),
    );
    const first = new ServiceCatalogService().buildSnapshot(
      await new ServiceCatalogService().activePricing(
        harness.manager,
        'type-1',
      ),
    );
    const second = await admin.upsertPricing(actor, {
      serviceTypeId: 'type-1',
      amountMinor: 2000,
      currency: 'IRR',
      commissionBps: 2000,
      active: true,
    });
    expect(second.version).toBe(2);
    expect(harness.repository('PricingConfig')[0].active).toBe(false);
    expect(harness.repository('PricingConfig')[1].active).toBe(true);
    expect(first.amount_minor).toBe(1000);
    expect(auditLog).toHaveBeenCalled();
  });
});
