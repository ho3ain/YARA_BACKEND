import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserProfileNotificationPreferences } from '../../../entities/user-profiles/notification-preferences.entity';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

@Injectable()
export class UserPreferencesService {
  constructor(
    @InjectRepository(UserProfileNotificationPreferences)
    private readonly notificationPrefRepo: Repository<UserProfileNotificationPreferences>,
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
