import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { NotificationPreferences } from 'src/entities/notification/notification-preferences.entity';
import { Repository } from 'typeorm';
import { UpdateNotificationPreferencesDto } from '../dto/update-notification-preferences.dto';
import { NotificationChannel } from '../enums/notification-channel.enum';

@Injectable()
export class NotificationPreferencesService {
  constructor(
    @InjectRepository(NotificationPreferences)
    private preferencesRepository: Repository<NotificationPreferences>,
  ) {}

  async getUserPreferences(user_id: string) {
    let pref = await this.preferencesRepository.findOne({
      where: { user_id },
    });

    if (!pref) {
      pref = this.preferencesRepository.create({
        user_id,
        email_enabled: true,
        push_enabled: true,
        sms_enabled: false,
      });

      await this.preferencesRepository.save(pref);
    }

    return pref;
  }

  async updateNotificationPreferences(
    user_id: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    const pref = await this.getUserPreferences(user_id);

    Object.assign(pref, dto);

    return this.preferencesRepository.save(pref);
  }

  isChannelEnabled(
    pref: NotificationPreferences | null,
    channel: NotificationChannel,
  ) {
    if (!pref) return true;

    switch (channel) {
      case NotificationChannel.EMAIL:
        return pref.email_enabled;
      case NotificationChannel.PUSH:
        return pref.push_enabled;
      case NotificationChannel.SMS:
        return pref.sms_enabled;
      default:
        return true;
    }
  }
}
