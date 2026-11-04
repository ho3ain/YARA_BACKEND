import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationPreferences } from '../../../entities/notification/notification-preferences.entity';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

/**
 * Notification preferences for the profile surfaces
 * (`GET/PATCH /{patient,caregiver,pharmacist}/profile/notifications`).
 *
 * NOT-001/NOT-002: the canonical model is `notification.notification_preferences`
 * (channel flags). This service used to inject the deprecated
 * `user_profiles.notification_preferences` entity; that table is not part of the
 * migrated schema, so the endpoint answered 500 for every caller
 * (`relation "user_profiles.notification_preferences" does not exist`). The
 * legacy entity is still used by `NotificationPreferenceReconciliationService`
 * for the one-way reconciliation bridge, and must not be injected anywhere else.
 */
@Injectable()
export class UserPreferencesService {
  constructor(
    @InjectRepository(NotificationPreferences)
    private readonly notificationPrefRepo: Repository<NotificationPreferences>,
  ) {}

  async getNotificationPreferences(user_id: string) {
    let pref = await this.notificationPrefRepo.findOne({
      where: { user_id },
    });

    if (!pref) {
      pref = this.notificationPrefRepo.create({ user_id });
      pref = await this.notificationPrefRepo.save(pref);
    }

    return pref;
  }

  async updateNotificationPreferences(
    user_id: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    await this.notificationPrefRepo.upsert(
      {
        user_id,
        ...dto,
      },
      ['user_id'],
    );

    return this.notificationPrefRepo.findOne({
      where: { user_id },
    });
  }
}
