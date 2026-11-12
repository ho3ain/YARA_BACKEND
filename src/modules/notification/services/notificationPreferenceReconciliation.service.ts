import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationPreferences as CanonicalNotificationPreferences } from '../../../entities/notification/notification-preferences.entity';
import { UserProfileNotificationPreferences as LegacyUserProfilePreferences } from '../../../entities/user-profiles/notification-preferences.entity';

/**
 * Result of a single preference reconciliation (NOT-002).
 */
export type PreferenceReconciliationStatus =
  | 'created' // canonical row did not exist; created from legacy
  | 'updated' // canonical row existed; merged with legacy
  | 'unchanged' // canonical already in sync
  | 'quarantined' // conflict between sources; preserved as-is
  | 'legacy_only' // no canonical; legacy was used as source of truth
  | 'no_legacy'; // no legacy record existed; canonical remains canonical

export interface PreferenceReconciliationResult {
  user_id: string;
  status: PreferenceReconciliationStatus;
  reason?: string;
  canonical: CanonicalNotificationPreferences;
  legacy?: LegacyUserProfilePreferences;
}

interface MappingInputs {
  legacy: LegacyUserProfilePreferences;
  canonical: CanonicalNotificationPreferences;
}

/**
 * Notification Preference Reconciliation Service (NOT-002).
 *
 * Two stores previously existed:
 *   - canonical:  entities/notification/notification-preferences.entity.ts
 *                 (channel flags: email_enabled/push_enabled/sms_enabled)
 *   - legacy:     entities/user-profiles/notification-preferences.entity.ts
 *                 (semantic flags: medication_reminders, refill_alerts,
 *                  caregiver_alerts, email_notifications, push_notifications,
 *                  sms_notifications)
 *
 * Deterministic precedence:
 *   - When only one side exists, the existing record wins.
 *   - When both exist, the canonical record wins (canonical is the
 *     runtime contract). Legacy fields are used ONLY to backfill a
 *     missing canonical field; the legacy semantic flags are
 *     translated into the closest canonical channel flag.
 *   - When both sides exist AND the canonical fields have non-default
 *     values that conflict with the legacy translation, the record is
 *     quarantined: the canonical row is preserved and a reason is
 *     returned for the audit log.
 *
 * The reconciliation is idempotent: repeated calls produce the same
 * result. It never deletes legacy data.
 */
@Injectable()
export class NotificationPreferenceReconciliationService {
  private readonly logger = new Logger(
    NotificationPreferenceReconciliationService.name,
  );

  constructor(
    @InjectRepository(CanonicalNotificationPreferences)
    private readonly canonicalRepo: Repository<CanonicalNotificationPreferences>,
    @InjectRepository(LegacyUserProfilePreferences)
    private readonly legacyRepo: Repository<LegacyUserProfilePreferences>,
  ) {}

  /**
   * Reconciles a single user_id. Safe to call repeatedly.
   */
  async reconcileUser(userId: string): Promise<PreferenceReconciliationResult> {
    const legacy = await this.legacyRepo.findOne({
      where: { user_id: userId },
    });
    const canonical = await this.canonicalRepo.findOne({
      where: { user_id: userId },
    });

    if (!legacy && !canonical) {
      const created = await this.canonicalRepo.save(
        this.canonicalRepo.create({
          user_id: userId,
          email_enabled: true,
          push_enabled: true,
          sms_enabled: false,
          in_app_enabled: true,
        }),
      );
      return { user_id: userId, status: 'no_legacy', canonical: created };
    }

    if (!canonical) {
      const created = await this.canonicalRepo.save(
        this.canonicalRepo.create({
          user_id: userId,
          email_enabled: legacy!.email_notifications,
          push_enabled: legacy!.push_notifications,
          sms_enabled: legacy!.sms_notifications,
          in_app_enabled: true,
          last_reconciled_at: new Date(),
        }),
      );
      return {
        user_id: userId,
        status: 'created',
        canonical: created,
        legacy: legacy!,
      };
    }

    if (!legacy) {
      return { user_id: userId, status: 'legacy_only', canonical };
    }

    // Both exist. Compute the would-be legacy translation.
    const wouldBeFromLegacy = this.translateLegacyToCanonical(legacy);

    // If the canonical record is still at default values, it is
    // safe to refresh from the legacy translation.
    if (this.isCanonicalAtDefault(canonical)) {
      canonical.email_enabled = wouldBeFromLegacy.email_enabled;
      canonical.push_enabled = wouldBeFromLegacy.push_enabled;
      canonical.sms_enabled = wouldBeFromLegacy.sms_enabled;
      canonical.last_reconciled_at = new Date();
      const saved = await this.canonicalRepo.save(canonical);
      return {
        user_id: userId,
        status: 'updated',
        canonical: saved,
        legacy,
      };
    }

    // Canonical has user-set values. Compare with the legacy translation.
    const conflict = this.detectConflict(canonical, wouldBeFromLegacy);
    if (conflict) {
      return {
        user_id: userId,
        status: 'quarantined',
        reason: conflict,
        canonical,
        legacy,
      };
    }

    // No conflict but canonical is not at default; canonical wins.
    canonical.last_reconciled_at = new Date();
    const saved = await this.canonicalRepo.save(canonical);
    return {
      user_id: userId,
      status: 'unchanged',
      canonical: saved,
      legacy,
    };
  }

  /**
   * Reconciles every user that has either a canonical or a legacy
   * record. Returns a summary.
   */
  async reconcileAll(): Promise<{
    total: number;
    byStatus: Record<PreferenceReconciliationStatus, number>;
  }> {
    const userIds = new Set<string>();
    const canonicalRows = await this.canonicalRepo.find();
    const legacyRows = await this.legacyRepo.find();
    canonicalRows.forEach((r) => userIds.add(r.user_id));
    legacyRows.forEach((r) => userIds.add(r.user_id));

    const byStatus: Record<PreferenceReconciliationStatus, number> = {
      created: 0,
      updated: 0,
      unchanged: 0,
      quarantined: 0,
      legacy_only: 0,
      no_legacy: 0,
    };

    for (const userId of userIds) {
      const result = await this.reconcileUser(userId);
      byStatus[result.status] += 1;
    }

    return { total: userIds.size, byStatus };
  }

  // ----------------------
  // Internal helpers
  // ----------------------

  private translateLegacyToCanonical(legacy: LegacyUserProfilePreferences) {
    // The legacy semantic flags aggregate to a single channel-level
    // preference per channel. The mapping is:
    //   email_notifications OR (medication_reminders OR refill_alerts OR caregiver_alerts)
    //     → email_enabled
    //   push_notifications OR (medication_reminders OR refill_alerts OR caregiver_alerts)
    //     → push_enabled
    //   sms_notifications
    //     → sms_enabled
    const anySemantic = Boolean(
      legacy.medication_reminders ||
      legacy.refill_alerts ||
      legacy.caregiver_alerts,
    );
    return {
      email_enabled: Boolean(legacy.email_notifications) || anySemantic,
      push_enabled: Boolean(legacy.push_notifications) || anySemantic,
      sms_enabled: Boolean(legacy.sms_notifications),
    };
  }

  private isCanonicalAtDefault(c: CanonicalNotificationPreferences): boolean {
    return (
      c.email_enabled === true &&
      c.push_enabled === true &&
      c.sms_enabled === false &&
      c.in_app_enabled === true
    );
  }

  private detectConflict(
    canonical: CanonicalNotificationPreferences,
    translated: {
      email_enabled: boolean;
      push_enabled: boolean;
      sms_enabled: boolean;
    },
  ): string | null {
    const diffs: string[] = [];
    if (canonical.email_enabled !== translated.email_enabled) {
      diffs.push(
        `email (canonical=${canonical.email_enabled} vs legacy=${translated.email_enabled})`,
      );
    }
    if (canonical.push_enabled !== translated.push_enabled) {
      diffs.push(
        `push (canonical=${canonical.push_enabled} vs legacy=${translated.push_enabled})`,
      );
    }
    if (canonical.sms_enabled !== translated.sms_enabled) {
      diffs.push(
        `sms (canonical=${canonical.sms_enabled} vs legacy=${translated.sms_enabled})`,
      );
    }
    return diffs.length ? diffs.join('; ') : null;
  }
}
