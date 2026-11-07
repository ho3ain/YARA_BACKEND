import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import {
  PricingConfig,
  ServiceTypeConfig,
} from '../../service-case/entities/service-catalog.entity';
import { PHARMACIST_DOMAIN } from '../../service-case/services/helpers';
import { CommercePolicyService } from './policy.service';

type PricingPolicy = Record<string, unknown> & {
  single_price_minor: number;
  provider_share_minor: number;
  platform_share_minor: number;
  currency: string;
};

/**
 * Gap 21 / C-04 option A: ONE canonical pricing source.
 * `CommercePolicy.pricing` is the owner-frozen, versioned source of truth;
 * this bridge mirrors it into a versioned `PricingConfig` row so the legacy
 * `ServiceCatalogService` sees exactly the same numbers. `commission_bps` is
 * derived for reporting only and never overrides the explicit amounts.
 */
@Injectable()
export class CommercePricingBridgeService {
  constructor(private readonly policies: CommercePolicyService) {}

  async sync(
    manager: EntityManager,
    actorUserId: string,
    now = new Date(),
  ): Promise<{ service_type: ServiceTypeConfig; pricing: PricingConfig }> {
    const pricing = await this.policies.effective<PricingPolicy>(
      manager,
      'pricing',
      now,
    );
    if (
      pricing.single_price_minor !==
      pricing.provider_share_minor + pricing.platform_share_minor
    ) {
      throw new ServiceUnavailableException('INVALID_PRICING_SPLIT');
    }

    const types = manager.getRepository(ServiceTypeConfig);
    let serviceType = await types.findOne({
      where: {
        domain: PHARMACIST_DOMAIN,
        key: 'text_consultation',
        active: true,
      },
    });
    if (!serviceType) {
      serviceType = await types.save({
        service_type_id: randomUUID(),
        domain: PHARMACIST_DOMAIN,
        key: 'text_consultation',
        name_fa: 'text_consultation',
        version: 1,
        active: true,
        effective_from: now,
        validation_status: 'validated',
        approval_status: 'awaiting_product_approval',
        schema_version: 1,
        form_schema_id: null,
      } as unknown as ServiceTypeConfig);
    }

    const repo = manager.getRepository(PricingConfig);
    const activeRows = await repo.find({
      where: { service_type_id: serviceType.service_type_id, active: true },
    });
    for (const row of activeRows) {
      row.active = false;
      await repo.save(row);
    }
    const allRows = await repo.find({
      where: { service_type_id: serviceType.service_type_id },
    });
    const version = Math.max(0, ...allRows.map((row) => row.version)) + 1;
    const commissionBps = Math.floor(
      (pricing.platform_share_minor * 10000) / pricing.single_price_minor,
    );
    const saved = await repo.save({
      pricing_config_id: randomUUID(),
      service_type_id: serviceType.service_type_id,
      version,
      amount_minor: pricing.single_price_minor,
      currency: pricing.currency,
      commission_bps: commissionBps,
      provider_share_minor: pricing.provider_share_minor,
      platform_share_minor: pricing.platform_share_minor,
      active: true,
      effective_from: now,
      validation_status: 'validated',
      approval_status: 'awaiting_product_approval',
      schema_version: 1,
    } as unknown as PricingConfig);
    void actorUserId;
    return { service_type: serviceType, pricing: saved };
  }
}
