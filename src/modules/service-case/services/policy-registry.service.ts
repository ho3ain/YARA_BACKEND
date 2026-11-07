import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { EntityManager } from 'typeorm';

import { ServicePolicy } from '../entities/service-catalog.entity';
import { SAFE_MEDICAL_MIME_WHITELIST } from '../../consultation-commerce/constants';
import {
  PHARMACIST_DOMAIN,
  requiredObject,
  requiredPositiveInt,
  requiredString,
} from './helpers';

export const POLICY_KEYS = [
  'safety',
  'files',
  'assignment',
  'follow_up',
  'consent',
  'notifications',
  'refund',
  'scanner',
  'payment_reconciliation',
] as const;
export type PolicyKey = (typeof POLICY_KEYS)[number];

export interface PolicySnapshot {
  version: number;
  captured_at: string;
  policies: Record<
    string,
    {
      policy_id: string;
      version: number;
      effective_from: string | null;
      config_hash: string;
      validation_status: string;
    }
  >;
}

export interface ReadinessPolicyReport {
  required: readonly string[];
  present: string[];
  missing: string[];
  invalid: string[];
  effective: boolean;
}

/**
 * Single policy validation / versioning / snapshot authority. NO policy value
 * is hardcoded: the admin supplies values and the service only validates shape
 * and internal consistency. A case/payment stores the exact versions used.
 */
@Injectable()
export class PolicyRegistryService {
  validate(key: string, config: Record<string, unknown>): void {
    if (!POLICY_KEYS.includes(key as PolicyKey)) {
      throw new BadRequestException(`POLICY_KEY_NOT_SUPPORTED: ${key}`);
    }
    try {
      switch (key as PolicyKey) {
        case 'safety': {
          requiredString(config, 'policy_version');
          const notices = requiredObject(config, 'notice_templates');
          for (const field of [
            'scope_notice_fa',
            'emergency_notice_fa',
            'consultation_notice_fa',
          ]) {
            requiredString(notices, field);
          }
          if (!Array.isArray(config.emergency_topic_keys)) {
            throw new BadRequestException(
              'POLICY_INVALID: emergency_topic_keys',
            );
          }
          if (!Array.isArray(config.allowed_referral_domains)) {
            throw new BadRequestException(
              'POLICY_INVALID: allowed_referral_domains',
            );
          }
          break;
        }
        case 'files': {
          requiredString(config, 'storage_dir');
          requiredPositiveInt(config, 'max_bytes');
          requiredPositiveInt(config, 'max_files_per_case');
          requiredPositiveInt(config, 'signed_url_ttl_seconds');
          if (
            !Array.isArray(config.allowed_mime_types) ||
            config.allowed_mime_types.length === 0
          ) {
            throw new BadRequestException('POLICY_INVALID: allowed_mime_types');
          }
          for (const mime of config.allowed_mime_types as unknown[]) {
            if (
              typeof mime !== 'string' ||
              !(SAFE_MEDICAL_MIME_WHITELIST as readonly string[]).includes(mime)
            ) {
              throw new BadRequestException(
                'POLICY_INVALID: allowed_mime_types_unsafe',
              );
            }
          }
          break;
        }
        case 'assignment': {
          requiredString(config, 'timezone');
          for (const field of [
            'offer_ttl_minutes',
            'topic_match_weight',
            'intent_match_weight',
            'load_balance_weight',
            'availability_weight',
          ]) {
            requiredPositiveInt(config, field);
          }
          requiredObject(config, 'priority_weights');
          break;
        }
        case 'follow_up':
          requiredPositiveInt(config, 'max_followups');
          break;
        case 'consent': {
          requiredString(config, 'policy_version');
          requiredPositiveInt(config, 'max_ttl_minutes');
          const purposes = requiredObject(config, 'approved_purposes');
          for (const [purpose, value] of Object.entries(purposes)) {
            if (
              !purpose ||
              typeof value !== 'object' ||
              value === null ||
              Array.isArray(value)
            ) {
              throw new BadRequestException(
                'POLICY_INVALID: approved_purposes',
              );
            }
            const entry = value as Record<string, unknown>;
            requiredString(entry, 'text_version');
            if (!Array.isArray(entry.scopes)) {
              throw new BadRequestException('POLICY_INVALID: consent scopes');
            }
          }
          break;
        }
        case 'notifications': {
          requiredString(config, 'template_version');
          requiredPositiveInt(config, 'outbox_max_attempts');
          requiredObject(config, 'templates');
          break;
        }
        case 'refund': {
          requiredString(config, 'policy_version');
          if (!Array.isArray(config.allowed_reasons)) {
            throw new BadRequestException('POLICY_INVALID: allowed_reasons');
          }
          if (typeof config.partial_refund_enabled !== 'boolean') {
            throw new BadRequestException(
              'POLICY_INVALID: partial_refund_enabled',
            );
          }
          if (typeof config.automatic_refunds_enabled !== 'boolean') {
            throw new BadRequestException(
              'POLICY_INVALID: automatic_refunds_enabled',
            );
          }
          requiredString(config, 'refund_approval_permission');
          break;
        }
        case 'scanner': {
          requiredString(config, 'policy_version');
          requiredPositiveInt(config, 'max_attempts');
          requiredPositiveInt(config, 'lease_seconds');
          if (config.fail_closed !== true) {
            throw new BadRequestException(
              'POLICY_INVALID: fail_closed must be true',
            );
          }
          break;
        }
        case 'payment_reconciliation': {
          requiredString(config, 'policy_version');
          for (const field of [
            'interval_minutes',
            'max_attempts',
            'stale_after_minutes',
          ]) {
            requiredPositiveInt(config, field);
          }
          break;
        }
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `POLICY_INVALID: ${key} failed shape validation`,
      );
    }
  }

  private effective(row: ServicePolicy, now = new Date()): boolean {
    if (!row.active) return false;
    if (row.validation_status !== 'validated') return false;
    if (!row.effective_from) return true;
    return row.effective_from.getTime() <= now.getTime();
  }

  async active(
    manager: EntityManager,
    key: PolicyKey,
    now = new Date(),
  ): Promise<ServicePolicy> {
    const rows = await manager.getRepository(ServicePolicy).find({
      where: { domain: PHARMACIST_DOMAIN, key, active: true },
    });
    const row = rows
      .filter((candidate) => this.effective(candidate, now))
      .sort((a, b) => b.version - a.version)[0];
    if (!row) {
      throw new ServiceUnavailableException(
        `POLICY_NOT_EFFECTIVE: ${key} requires an approved, validated, effective version`,
      );
    }
    return row;
  }

  async snapshot(
    manager: EntityManager,
    now = new Date(),
  ): Promise<PolicySnapshot> {
    const rows = await manager.getRepository(ServicePolicy).find({
      where: { domain: PHARMACIST_DOMAIN, active: true },
    });
    const effective = rows.filter((row) => this.effective(row, now));
    const policies: PolicySnapshot['policies'] = {};
    for (const row of effective) {
      policies[row.key] = {
        policy_id: row.policy_id,
        version: row.version,
        effective_from: row.effective_from?.toISOString() ?? null,
        config_hash: createHash('sha256')
          .update(JSON.stringify(row.config))
          .digest('hex'),
        validation_status: row.validation_status,
      };
    }
    return {
      version:
        effective.reduce((max, row) => Math.max(max, row.version), 0) + 1,
      captured_at: now.toISOString(),
      policies,
    };
  }

  async readiness(
    manager: EntityManager,
    now = new Date(),
  ): Promise<ReadinessPolicyReport> {
    const rows = await manager.getRepository(ServicePolicy).find({
      where: { domain: PHARMACIST_DOMAIN, active: true },
    });
    const present: string[] = [];
    const invalid: string[] = [];
    for (const key of POLICY_KEYS) {
      const row = rows
        .filter((candidate) => candidate.key === key)
        .sort((a, b) => b.version - a.version)[0];
      if (!row) continue;
      present.push(key);
      try {
        this.validate(key, row.config);
        if (!this.effective(row, now)) invalid.push(`${key}:not_effective`);
      } catch {
        invalid.push(`${key}:invalid_config`);
      }
    }
    const missing = POLICY_KEYS.filter((key) => !present.includes(key));
    return {
      required: POLICY_KEYS,
      present,
      missing,
      invalid,
      effective: missing.length === 0 && invalid.length === 0,
    };
  }
}
