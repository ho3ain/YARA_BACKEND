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
