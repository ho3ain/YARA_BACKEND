import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import {
  COMMERCE_POLICY_KEYS,
  DANGEROUS_POLICY_KEYS,
  FROZEN_DEFAULTS,
  SAFE_MEDICAL_MIME_WHITELIST,
  type CommercePolicyKey,
} from '../constants';
import {
  CommercePolicy,
  CommercePolicyChange,
} from '../entities/commerce.entity';
import {
  deepMerge,
  hashConfig,
  isNonNegativeInt,
  isPositiveInt,
  safeCommerceMetadata,
} from './helpers';

export interface CommercePolicySnapshot {
  version: number;
  captured_at: string;
  policies: Record<string, Record<string, unknown>>;
  hashes: Record<string, string>;
}

export interface PolicyChangeInput {
  key: CommercePolicyKey;
  patch: Record<string, unknown>;
  actorUserId: string;
  reason: string;
  now?: Date;
}

/** §1 + §13: versioned, admin-editable, snapshotted, auditable business rules. */
@Injectable()
export class CommercePolicyService {
  private repo(manager: EntityManager): Repository<CommercePolicy> {
    return manager.getRepository(CommercePolicy);
  }

  private history(manager: EntityManager): Repository<CommercePolicyChange> {
    return manager.getRepository(CommercePolicyChange);
  }

  validate(key: CommercePolicyKey, config: Record<string, unknown>): void {
    if (!(COMMERCE_POLICY_KEYS as readonly string[]).includes(key)) {
      throw new BadRequestException('COMMERCE_POLICY_KEY_NOT_SUPPORTED');
    }
    const fail = (field: string): never => {
      throw new BadRequestException(`COMMERCE_POLICY_INVALID: ${key}.${field}`);
    };
    switch (key) {
      case 'pricing': {
        if (!isPositiveInt(config.single_price_minor))
          fail('single_price_minor');
        if (config.currency !== 'IRR') fail('currency');
        const provider = config.provider_share_minor;
        const platform = config.platform_share_minor;
        // Consolidated owner document: the exact provider/platform split is
        // still OPEN. Both null means fail-closed; both present means an
        // admin-approved explicit split that must equal the price.
        if (provider === null && platform === null) {
          if (config.share_decision_pending !== true)
            fail('share_decision_pending');
        } else {
          if (!isNonNegativeInt(provider)) fail('provider_share_minor');
          if (!isNonNegativeInt(platform)) fail('platform_share_minor');
          if (
            (config.single_price_minor as number) !==
            (provider as number) + (platform as number)
          )
            fail('split_equality');
        }
        break;
      }
      case 'trial': {
        if (!isPositiveInt(config.initial_count)) fail('initial_count');
        if (config.lifetime_not_monthly !== true) fail('lifetime_not_monthly');
        if (config.expires !== false) fail('expires');
        if (config.added_to_cash_wallet !== false) fail('added_to_cash_wallet');
        if (config.explicit_choice_required !== true)
          fail('explicit_choice_required');
        break;
      }
      case 'pro': {
        if (!Array.isArray(config.plan_quotas)) fail('plan_quotas');
        if (!(config.plan_quotas as unknown[]).every((q) => isPositiveInt(q)))
          fail('plan_quotas');
        if (config.quota_carry_over !== false) fail('quota_carry_over');
        if (config.provider_share_independent_of_price !== true)
          fail('provider_share_independent_of_price');
        if (config.doctor_in_pro === true && config.doctor_fee_minor === null)
          throw new ForbiddenException('DOCTOR_FEE_NOT_DECIDED');
        break;
      }
      case 'wallet': {
        if (config.cash_withdrawal_enabled !== false)
          throw new ForbiddenException(
            'WALLET_WITHDRAWAL_NEEDS_LEGAL_APPROVAL',
          );
        if (config.transfer_between_users !== false)
          fail('transfer_between_users');
        if (config.interest_enabled !== false) fail('interest_enabled');
        break;
      }
      case 'settlement': {
        if (config.mode !== 'manual_bank_transfer') fail('mode');
        const calendar = config.calendar_days;
        if (Array.isArray(calendar)) {
          if (calendar.length !== 2 || calendar[0] !== 14 || calendar[1] !== 28)
            fail('calendar_days');
          if (config.appeal_window_hours !== 72) fail('appeal_window_hours');
          if (config.interval_days !== null) fail('interval_days_must_be_null');
          if (config.reserved_minor !== null)
            fail('reserved_minor_must_be_null');
        } else {
          if (!isPositiveInt(config.interval_days)) fail('interval_days');
          if (!isNonNegativeInt(config.reserved_minor)) fail('reserved_minor');
        }
        if (
          config.earning_trigger !== 'final_answer_and_completed_case' &&
          config.earning_trigger !== 'patient_confirmed_end_and_no_appeal'
        )
          fail('earning_trigger');
        break;
      }
      case 'refund': {
        if (typeof config.automatic_refunds_enabled !== 'boolean')
          fail('automatic_refunds_enabled');
        if (config.approval_required !== true) fail('approval_required');
        if (config.reason_required !== true) fail('reason_required');
        break;
      }
      case 'files': {
        const mimes = config.allowed_mime_types;
        if (!Array.isArray(mimes) || mimes.length === 0)
          fail('allowed_mime_types');
        for (const mime of mimes as unknown[]) {
          if (
            typeof mime !== 'string' ||
            !(SAFE_MEDICAL_MIME_WHITELIST as readonly string[]).includes(mime)
          )
            fail('allowed_mime_types_unsafe');
        }
        if (config.download_direct_disabled !== true)
          fail('download_direct_disabled');
        if (
          config.provider_access_until !== 'case_closed' &&
          config.provider_access_until !== 'closed_plus_72h'
        )
          fail('provider_access_until');
        if (
          config.provider_access_until === 'closed_plus_72h' &&
          config.access_window_hours !== 72
        )
          fail('access_window_hours');
        if (config.admin_support_content_access !== false)
          fail('admin_support_content_access');
        if (config.absolute_screenshot_prevention_claimed !== false)
          fail('absolute_screenshot_prevention_claimed');
        if (
          config.viewer_ttl_seconds !== null &&
          !isPositiveInt(config.viewer_ttl_seconds)
        )
          fail('viewer_ttl_seconds');
        break;
      }
      case 'safety': {
        for (const field of [
          'automatic_emergency_detection',
          'smart_triage',
          'emergency_connection',
          'immediate_response_promise',
        ]) {
          if (config[field] !== false) fail(field);
        }
        if (config.warning_required_in_request_flow !== true)
          fail('warning_required_in_request_flow');
        if (config.notice_text_fa !== null && config.legal_approved !== true)
          throw new ForbiddenException('SAFETY_NOTICE_NEEDS_LEGAL_APPROVAL');
        break;
      }
      case 'operations': {
        if (config.phi_in_general_logs !== false) fail('phi_in_general_logs');
        if (config.incident_id_required !== true) fail('incident_id_required');
        break;
      }
      case 'doctor': {
        if (config.enabled === true) {
          if (!isPositiveInt(config.fee_minor))
            throw new ForbiddenException('DOCTOR_FEE_NOT_DECIDED');
        }
        if (config.in_pro === true && config.enabled !== true)
          throw new ForbiddenException('DOCTOR_SERVICE_NOT_ENABLED');
        break;
      }
    }
  }

  /** Seed the owner-frozen initial version. Never overwrites existing rows. */
  async seedDefaults(
    manager: EntityManager,
    actorUserId: string,
    now = new Date(),
  ): Promise<void> {
    for (const key of COMMERCE_POLICY_KEYS) {
      const existing = await this.repo(manager).findOne({
        where: { key, version: 1 },
      });
      if (existing) continue;
      const config = FROZEN_DEFAULTS[key] as unknown as Record<string, unknown>;
      this.validate(key, config);
      await this.repo(manager).save({
        key,
        version: 1,
        config,
        validation_status: 'validated',
        approval_status: 'owner_frozen',
        effective_from: now,
        config_hash: hashConfig(config),
        change_reason: 'owner_frozen_2026-11-07',
        changed_by: actorUserId,
        active: true,
      } as CommercePolicy);
    }
  }

  async effective<T extends Record<string, unknown>>(
    manager: EntityManager,
    key: CommercePolicyKey,
    now = new Date(),
  ): Promise<T> {
    const rows = await this.repo(manager).find({ where: { key } });
    const usable = rows
      .filter(
        (row) =>
          row.active === true &&
          row.validation_status === 'validated' &&
          (row.approval_status === 'owner_frozen' ||
            row.approval_status === 'reconfirmed') &&
          (row.effective_from === null ||
            row.effective_from.getTime() <= now.getTime()),
      )
      .sort((a, b) => b.version - a.version);
    if (!usable.length) {
      throw new ServiceUnavailableException(
        `COMMERCE_POLICY_NOT_CONFIGURED: ${key}`,
      );
    }
    return usable[0].config as T;
  }

  async snapshot(
    manager: EntityManager,
    now = new Date(),
  ): Promise<CommercePolicySnapshot> {
    const policies: Record<string, Record<string, unknown>> = {};
    const hashes: Record<string, string> = {};
    let version = 0;
    for (const key of COMMERCE_POLICY_KEYS) {
      const rows = await this.repo(manager).find({ where: { key } });
      const usable = rows
        .filter(
          (row) =>
            row.active === true &&
            row.validation_status === 'validated' &&
            (row.approval_status === 'owner_frozen' ||
              row.approval_status === 'reconfirmed'),
        )
        .sort((a, b) => b.version - a.version);
      if (!usable.length) {
        throw new ServiceUnavailableException(
          `COMMERCE_POLICY_NOT_CONFIGURED: ${key}`,
        );
      }
      policies[key] = usable[0].config;
      hashes[key] = usable[0].config_hash;
      version += usable[0].version;
    }
    return {
      version,
      captured_at: now.toISOString(),
      policies,
      hashes,
    };
  }

  async change(
    manager: EntityManager,
    input: PolicyChangeInput,
  ): Promise<CommercePolicy> {
    const now = input.now ?? new Date();
    if (!input.reason || input.reason.trim().length < 3) {
      throw new BadRequestException('POLICY_CHANGE_REASON_REQUIRED');
    }
    const current = await this.effective<Record<string, unknown>>(
      manager,
      input.key,
      now,
    );
    const next = deepMerge(current, input.patch);
    this.validate(input.key, next);
    const rows = await this.repo(manager).find({ where: { key: input.key } });
    const nextVersion = Math.max(0, ...rows.map((row) => row.version)) + 1;
    const dangerous = DANGEROUS_POLICY_KEYS.includes(input.key);
    const record = await this.repo(manager).save({
      key: input.key,
      version: nextVersion,
      config: next,
      validation_status: 'validated',
      approval_status: dangerous ? 'awaiting_reconfirmation' : 'reconfirmed',
      effective_from: now,
      config_hash: hashConfig(next),
      change_reason: input.reason,
      changed_by: input.actorUserId,
      active: !dangerous,
    } as CommercePolicy);
    await this.history(manager).save({
      key: input.key,
      from_version: nextVersion - 1,
      to_version: nextVersion,
      actor_user_id: input.actorUserId,
      reason: input.reason,
      required_reconfirmation: dangerous,
      reconfirmed_by: dangerous ? null : input.actorUserId,
      reconfirmed_at: dangerous ? null : now,
    } as CommercePolicyChange);
    return record;
  }

  async reconfirm(
    manager: EntityManager,
    key: CommercePolicyKey,
    version: number,
    actorUserId: string,
    reason: string,
    now = new Date(),
  ): Promise<CommercePolicy> {
    if (!DANGEROUS_POLICY_KEYS.includes(key) || reason.trim().length < 3) {
      throw new BadRequestException('RECONFIRMATION_NOT_ALLOWED');
    }
    const row = await this.repo(manager).findOne({
      where: { key, version },
    });
    if (!row || row.approval_status !== 'awaiting_reconfirmation') {
      throw new ConflictException('POLICY_VERSION_NOT_AWAITING_RECONFIRMATION');
    }
    row.approval_status = 'reconfirmed';
    row.active = true;
    await this.repo(manager).save(row);
    const changes = await this.history(manager).find({
      where: { key, to_version: version },
    });
    for (const change of changes) {
      change.reconfirmed_by = actorUserId;
      change.reconfirmed_at = now;
      await this.history(manager).save(change);
    }
    return row;
  }

  async historyFor(
    manager: EntityManager,
    key: CommercePolicyKey,
  ): Promise<CommercePolicyChange[]> {
    return this.history(manager).find({ where: { key } });
  }

  /** Never returns PHI, tokens, raw bodies or long values. */
  safeSummary(snapshot: CommercePolicySnapshot): Record<string, unknown> {
    return safeCommerceMetadata({
      version: snapshot.version,
      captured_at: snapshot.captured_at,
      policy_hashes: snapshot.hashes,
    });
  }
}
