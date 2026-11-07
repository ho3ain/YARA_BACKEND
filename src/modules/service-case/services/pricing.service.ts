import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import {
  PricingConfig,
  ServicePolicy,
  ServiceTypeConfig,
  SlaPolicy,
} from '../entities/service-catalog.entity';
import { PHARMACIST_DOMAIN, TEXT_CONSULTATION_KEY } from './helpers';

export interface PriceSnapshot extends Record<string, unknown> {
  pricing_config_id: string;
  pricing_version: number;
  amount_minor: number;
  currency: string;
  commission_bps: number;
  commission_minor: number;
  provider_share_minor: number;
  captured_at: string;
}

function isEffective(
  row: {
    active?: boolean;
    effective_from?: Date | null;
    validation_status?: string;
  },
  now = new Date(),
): boolean {
  if (row.active !== true) return false;
  if (
    row.validation_status !== undefined &&
    row.validation_status !== 'validated'
  )
    return false;
  if (!row.effective_from) return true;
  return row.effective_from.getTime() <= now.getTime();
}

export function calculateSplit(
  amountMinor: number,
  commissionBps: number,
): { commission_minor: number; provider_share_minor: number } {
  const commissionMinor = Math.floor((amountMinor * commissionBps) / 10000);
  return {
    commission_minor: commissionMinor,
    provider_share_minor: amountMinor - commissionMinor,
  };
}

/** Tariffs, SLA and product policies are admin-managed, never hardcoded. */
@Injectable()
export class ServiceCatalogService {
  async activeServiceType(
    manager: EntityManager,
    key: string = TEXT_CONSULTATION_KEY,
  ): Promise<ServiceTypeConfig> {
    const rows = await manager.getRepository(ServiceTypeConfig).find({
      where: { domain: PHARMACIST_DOMAIN, key, active: true },
    });
    const row = rows
      .filter((candidate) => isEffective(candidate))
      .sort((a, b) => b.version - a.version)[0];
    if (!row) {
      throw new ServiceUnavailableException(
        'SERVICE_TYPE_NOT_CONFIGURED: an active service type is required',
      );
    }
    return row;
  }

  async activePricing(
    manager: EntityManager,
    serviceTypeId: string,
    now = new Date(),
  ): Promise<PricingConfig> {
    const rows = await manager.getRepository(PricingConfig).find({
      where: { service_type_id: serviceTypeId, active: true },
    });
    const row = rows
      .filter((candidate) => isEffective(candidate, now))
      .sort((a, b) => b.version - a.version)[0];
    if (!row) {
      throw new ServiceUnavailableException(
        'PRICING_NOT_CONFIGURED: an approved active tariff is required',
      );
    }
    return row;
  }

  async activeSla(
    manager: EntityManager,
    serviceTypeId: string,
    priority = 'standard',
  ): Promise<SlaPolicy> {
    const rows = await manager.getRepository(SlaPolicy).find({
      where: { service_type_id: serviceTypeId, priority, active: true },
    });
    const row = rows
      .filter((candidate) => isEffective(candidate))
      .sort((a, b) => b.version - a.version)[0];
    if (!row) {
      throw new ServiceUnavailableException(
        'SLA_POLICY_NOT_CONFIGURED: an approved active SLA is required',
      );
    }
    return row;
  }

  async activePolicy(
    manager: EntityManager,
    key: string,
  ): Promise<ServicePolicy | null> {
    const rows = await manager.getRepository(ServicePolicy).find({
      where: { domain: PHARMACIST_DOMAIN, key, active: true },
    });
    return (
      rows
        .filter((candidate) => isEffective(candidate))
        .sort((a, b) => b.version - a.version)[0] ?? null
    );
  }

  /** Safety/emergency notices are product-approved text, NEVER inferred. */
  async safetyPolicy(manager: EntityManager): Promise<ServicePolicy> {
    const row = await this.activePolicy(manager, 'safety');
    if (!row) {
      throw new ServiceUnavailableException(
        'SAFETY_POLICY_NOT_CONFIGURED: approved scope/referral/emergency text is required',
      );
    }
    return row;
  }

  buildSnapshot(pricing: PricingConfig, now = new Date()): PriceSnapshot {
    const amount = Number(pricing.amount_minor);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new ServiceUnavailableException('INVALID_PRICING_AMOUNT');
    }
    const explicitProvider = pricing.provider_share_minor;
    const explicitPlatform = pricing.platform_share_minor;
    const hasExplicit =
      explicitProvider !== null &&
      explicitProvider !== undefined &&
      explicitPlatform !== null &&
      explicitPlatform !== undefined;
    if (hasExplicit && explicitProvider + explicitPlatform !== amount) {
      throw new ServiceUnavailableException('INVALID_EXPLICIT_PRICING_SPLIT');
    }
    const split = hasExplicit
      ? {
          commission_minor: Number(explicitPlatform),
          provider_share_minor: Number(explicitProvider),
        }
      : calculateSplit(amount, pricing.commission_bps);
    return {
      pricing_config_id: pricing.pricing_config_id,
      pricing_version: pricing.version,
      amount_minor: amount,
      currency: pricing.currency,
      commission_bps: pricing.commission_bps,
      commission_minor: split.commission_minor,
      provider_share_minor: split.provider_share_minor,
      captured_at: now.toISOString(),
    };
  }
}
