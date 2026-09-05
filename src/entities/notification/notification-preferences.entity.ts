import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from 'typeorm';
import { User } from '../auth/user.entity';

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
@Entity({ schema: 'notification', name: 'notification_preferences' })
@Unique('UQ_notification_preferences_user_id', ['user_id'])
@Index(['user_id'])
export class NotificationPreferences {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  preference_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  /** Channel-level preference flags (canonical runtime contract). */
  @Column({ type: 'boolean', default: true, name: 'email_enabled' })
  email_enabled: boolean;

  @Column({ type: 'boolean', default: true, name: 'push_enabled' })
  push_enabled: boolean;

  @Column({ type: 'boolean', default: false, name: 'sms_enabled' })
  sms_enabled: boolean;

  /** In-app notifications are always on (this is a runtime toggle, not a user pref). */
  @Column({ type: 'boolean', default: true, name: 'in_app_enabled' })
  in_app_enabled: boolean;

  /**
   * Broadcast categories (SET-004). The four switches on the app's
   * "دسته‌بندی اعلان‌ها" screen.
   *
   * Contract that the dispatcher enforces, not the UI: these flags gate
   * MARKETING / SYSTEM broadcasts only. A treatment reminder
   * (`NotificationType.REMINDER`, `ESCALATION`) is delivered whatever the
   * user set here — turning off «پیشنهادها و تخفیف‌ها» must never hide a dose.
   * See `NotificationRoutingService` + `consent`/category checks in
   * `NotificationDispatcher`.
   */
  @Column({
    type: 'boolean',
    default: true,
    name: 'category_product_news',
  })
  category_product_news: boolean;

  @Column({ type: 'boolean', default: true, name: 'category_health_tips' })
  category_health_tips: boolean;

  @Column({ type: 'boolean', default: true, name: 'category_rewards' })
  category_rewards: boolean;

  @Column({ type: 'boolean', default: true, name: 'category_offers' })
  category_offers: boolean;

  /**
   * Privacy mode for reminder content (SET-003). When true the notification
   * body must not contain anything that reveals which treatment is due —
   * `buildReminderContent()` in the dispatcher is the single place that reads
   * it, so lock-screen text, banners and push payloads agree.
   */
  @Column({ type: 'boolean', default: false, name: 'hide_medication_name' })
  hide_medication_name: boolean;

  /**
   * How a reminder is presented on this account's devices:
   *   - `large`      heads-up with the expanded (big-text) style,
   *   - `standard`   ordinary notification,
   *   - `fullscreen` full-screen intent: the app opens over the screen, used by
   *                  people who miss silent banners (channel importance is raised
   *                  and the client registers `FullScreenIntent` permission).
   * The client maps this onto the OS channel; it is stored here so a second
   * phone gets the same behaviour.
   */
  @Column({
    type: 'varchar',
    length: 16,
    default: 'standard',
    name: 'reminder_style',
  })
  reminder_style: 'large' | 'standard' | 'fullscreen';

  /** Sound id for the reminder channel; `default` = the OS/keystore default. */
  @Column({
    type: 'varchar',
    length: 96,
    default: 'default',
    name: 'reminder_sound',
  })
  reminder_sound: string;

  /**
   * Repeating nudge while a dose stays unanswered: minutes between repeats,
   * `null` = off. Read by the escalation scheduler (`ReminderEscalationService`)
   * as the account default when a reminder has no stricter rule of its own.
   */
  @Column({
    type: 'int',
    nullable: true,
    name: 'repeat_interval_minutes',
  })
  repeat_interval_minutes: number | null;

  /**
   * Last applied legacy reconciliation. Used for audit and idempotency.
   * Format: ISO timestamp of the last successful reconciliation.
   */
  @Column({ type: 'timestamptz', nullable: true, name: 'last_reconciled_at' })
  last_reconciled_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
