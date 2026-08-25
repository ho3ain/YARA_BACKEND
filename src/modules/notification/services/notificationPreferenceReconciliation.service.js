"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var NotificationPreferenceReconciliationService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationPreferenceReconciliationService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const notification_preferences_entity_1 = require("../../../entities/notification/notification-preferences.entity");
const notification_preferences_entity_2 = require("../../../entities/user-profiles/notification-preferences.entity");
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
let NotificationPreferenceReconciliationService = NotificationPreferenceReconciliationService_1 = class NotificationPreferenceReconciliationService {
    constructor(canonicalRepo, legacyRepo) {
        this.canonicalRepo = canonicalRepo;
        this.legacyRepo = legacyRepo;
        this.logger = new common_1.Logger(NotificationPreferenceReconciliationService_1.name);
    }
    /**
     * Reconciles a single user_id. Safe to call repeatedly.
     */
    async reconcileUser(userId) {
        const legacy = await this.legacyRepo.findOne({ where: { user_id: userId } });
        let canonical = await this.canonicalRepo.findOne({
            where: { user_id: userId },
        });
        if (!legacy && !canonical) {
            const created = await this.canonicalRepo.save(this.canonicalRepo.create({
                user_id: userId,
                email_enabled: true,
                push_enabled: true,
                sms_enabled: false,
                in_app_enabled: true,
            }));
            return { user_id: userId, status: 'no_legacy', canonical: created };
        }
        if (!canonical) {
            const created = await this.canonicalRepo.save(this.canonicalRepo.create({
                user_id: userId,
                email_enabled: legacy.email_notifications,
                push_enabled: legacy.push_notifications,
                sms_enabled: legacy.sms_notifications,
                in_app_enabled: true,
                last_reconciled_at: new Date(),
            }));
            return {
                user_id: userId,
                status: 'created',
                canonical: created,
                legacy: legacy,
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
    async reconcileAll() {
        const userIds = new Set();
        const canonicalRows = await this.canonicalRepo.find();
        const legacyRows = await this.legacyRepo.find();
        canonicalRows.forEach((r) => userIds.add(r.user_id));
        legacyRows.forEach((r) => userIds.add(r.user_id));
        const byStatus = {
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
    translateLegacyToCanonical(legacy) {
        // The legacy semantic flags aggregate to a single channel-level
        // preference per channel. The mapping is:
        //   email_notifications OR (medication_reminders OR refill_alerts OR caregiver_alerts)
        //     → email_enabled
        //   push_notifications OR (medication_reminders OR refill_alerts OR caregiver_alerts)
        //     → push_enabled
        //   sms_notifications
        //     → sms_enabled
        const anySemantic = Boolean(legacy.medication_reminders ||
            legacy.refill_alerts ||
            legacy.caregiver_alerts);
        return {
            email_enabled: Boolean(legacy.email_notifications) || anySemantic,
            push_enabled: Boolean(legacy.push_notifications) || anySemantic,
            sms_enabled: Boolean(legacy.sms_notifications),
        };
    }
    isCanonicalAtDefault(c) {
        return (c.email_enabled === true &&
            c.push_enabled === true &&
            c.sms_enabled === false &&
            c.in_app_enabled === true);
    }
    detectConflict(canonical, translated) {
        const diffs = [];
        if (canonical.email_enabled !== translated.email_enabled) {
            diffs.push(`email (canonical=${canonical.email_enabled} vs legacy=${translated.email_enabled})`);
        }
        if (canonical.push_enabled !== translated.push_enabled) {
            diffs.push(`push (canonical=${canonical.push_enabled} vs legacy=${translated.push_enabled})`);
        }
        if (canonical.sms_enabled !== translated.sms_enabled) {
            diffs.push(`sms (canonical=${canonical.sms_enabled} vs legacy=${translated.sms_enabled})`);
        }
        return diffs.length ? diffs.join('; ') : null;
    }
};
exports.NotificationPreferenceReconciliationService = NotificationPreferenceReconciliationService;
exports.NotificationPreferenceReconciliationService = NotificationPreferenceReconciliationService = NotificationPreferenceReconciliationService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_preferences_entity_1.NotificationPreferences)),
    __param(1, (0, typeorm_1.InjectRepository)(notification_preferences_entity_2.NotificationPreferences)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], NotificationPreferenceReconciliationService);
