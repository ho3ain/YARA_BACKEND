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
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationPreferences = void 0;
const typeorm_1 = require("typeorm");
const user_entity_1 = require("../auth/user.entity");
/**
 * CANONICAL Notification Preferences (NOT-001).
 *
 * Architecture decision (NOT-001):
 *
 * Two preference models previously existed:
 *   - `entities/notification/notification-preferences.entity.ts` (channel flags)
 *   - `entities/user-profiles/notification-preferences.entity.ts` (semantic flags)
 *
 * Per Epic 9 + Playbook, the canonical model is the one owned by the
 * Notification domain. The user_profiles model is preserved as a deprecated
 * adapter and reconciled by `NotificationPreferenceReconciliationService`
 * (see NOT-002). It must NOT be used directly by services other than the
 * reconciliation bridge.
 *
 * Channel flags remain the runtime contract. Semantic flags were a
 * parallel abstraction; they are mapped deterministically into the channel
 * flags during reconciliation, and ambiguous combinations are quarantined.
 */
let NotificationPreferences = class NotificationPreferences {
};
exports.NotificationPreferences = NotificationPreferences;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], NotificationPreferences.prototype, "preference_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'user_id' }),
    __metadata("design:type", String)
], NotificationPreferences.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: true, name: 'email_enabled' }),
    __metadata("design:type", Boolean)
], NotificationPreferences.prototype, "email_enabled", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: true, name: 'push_enabled' }),
    __metadata("design:type", Boolean)
], NotificationPreferences.prototype, "push_enabled", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: false, name: 'sms_enabled' }),
    __metadata("design:type", Boolean)
], NotificationPreferences.prototype, "sms_enabled", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: true, name: 'in_app_enabled' }),
    __metadata("design:type", Boolean)
], NotificationPreferences.prototype, "in_app_enabled", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true, name: 'last_reconciled_at' }),
    __metadata("design:type", Date)
], NotificationPreferences.prototype, "last_reconciled_at", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], NotificationPreferences.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], NotificationPreferences.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'user_id' }),
    __metadata("design:type", user_entity_1.User)
], NotificationPreferences.prototype, "user", void 0);
exports.NotificationPreferences = NotificationPreferences = __decorate([
    (0, typeorm_1.Entity)({ schema: 'notification', name: 'notification_preferences' }),
    (0, typeorm_1.Unique)('UQ_notification_preferences_user_id', ['user_id']),
    (0, typeorm_1.Index)(['user_id'])
], NotificationPreferences);
