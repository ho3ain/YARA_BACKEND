import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * @deprecated Retained ONLY for non-destructive reconciliation (NOT-002).
 *
 * This model duplicates concepts that are now canonical in
 * `entities/notification/notification-preferences.entity.ts`.
 *
 * The reconciliation service (`NotificationPreferenceReconciliationService`)
 * reads this table to derive the canonical channel-level flags and
 * preserves the source rows. After reconciliation this table is no longer
 * read by any service at runtime.
 *
 * Do NOT register this entity in TypeOrmModule.forFeature for any new
 * module. New code must use the canonical model in
 * `entities/notification/notification-preferences.entity.ts`.
 *
 * IMPORTANT (DI token): this class is named `UserProfileNotificationPreferences`
 * on purpose. NestJS's `getRepositoryToken()` derives the injection token
 * from the CLASS NAME (`${entity.name}Repository`), so a class named
 * `NotificationPreferences` here would collide with the canonical entity's
 * token (`NotificationPreferencesRepository`) and the DI container would
 * silently hand the canonical services the LEGACY repository (wrong table).
 * Renaming the class keeps the table (`user_profiles.notification_preferences`)
 * unchanged while removing the token collision.
 */
@Entity({ schema: 'user_profiles', name: 'notification_preferences' })
export class UserProfileNotificationPreferences {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  id: string;

  @Column({ unique: true })
  user_id: string;

  @Column({ default: true })
  medication_reminders: boolean;

  @Column({ default: true })
  refill_alerts: boolean;

  @Column({ default: true })
  caregiver_alerts: boolean;

  @Column({ default: true })
  email_notifications: boolean;

  @Column({ default: true })
  push_notifications: boolean;

  @Column({ default: false })
  sms_notifications: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
