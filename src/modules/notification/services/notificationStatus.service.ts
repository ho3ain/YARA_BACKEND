import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';

import { NotificationQueryService } from './notificationQuery.service';
import { NotificationStatus } from '../enums/notification-status.enum';

@Injectable()
export class NotificationStatusService {
  constructor(
    @InjectRepository(NotificationEntity)
    private notificationRepository: Repository<NotificationEntity>,

    private queryService: NotificationQueryService,
  ) {}

  async updateStatus(
    id: string,
    status: NotificationStatus,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.status === NotificationStatus.FAILED ||
      notification.status === NotificationStatus.CANCELED
    ) {
      throw new BadRequestException(
        'Cannot update status of finalized notification',
      );
    }

    notification.status = status;

    if (status === NotificationStatus.SENT) {
      notification.sent_at = new Date();
    }

    if (status === NotificationStatus.DELIVERED) {
      notification.delivered_at = new Date();
    }

    return this.notificationRepository.save(notification);
  }

  async markAsRead(id: string): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    notification.status = NotificationStatus.READ;
    notification.read_at = new Date();

    return this.notificationRepository.save(notification);
  }
}
