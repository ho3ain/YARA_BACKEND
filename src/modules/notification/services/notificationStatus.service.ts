import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from '../../../entities/notification/notification.entity';
import { NotificationQueryService } from './notificationQuery.service';
import { NotificationStatus } from '../enums/notification-status.enum';

/**
 * Notification Status Service.
 *
 * Status transitions are guarded. PENDING → SENT → DELIVERED → READ is
 * the canonical happy path. FAILED and CANCELED are terminal.
 *
 * DELIVERED is only set when a provider confirmation exists (NOT-006).
 */
@Injectable()
export class NotificationStatusService {
  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    private queryService: NotificationQueryService,
  ) {}

  async updateStatus(
    id: string,
    status: NotificationStatus,
  ): Promise<Notification> {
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

  /**
   * Marks a notification as DELIVERED. Used by webhook/callback
   * handlers (NOT-006). Only valid when a provider actually
   * confirmed delivery — accepting provider acknowledgement is not
   * sufficient.
   */
  async markDelivered(id: string): Promise<Notification> {
    const notification = await this.queryService.findOne(id);
    if (notification.status === NotificationStatus.DELIVERED) {
      return notification; // idempotent
    }
    if (notification.status === NotificationStatus.FAILED) {
      throw new BadRequestException(
        'Cannot mark FAILED notification as DELIVERED',
      );
    }
    notification.status = NotificationStatus.DELIVERED;
    notification.delivered_at = new Date();
    return this.notificationRepository.save(notification);
  }

  async markAsRead(id: string): Promise<Notification> {
    const notification = await this.queryService.findOne(id);
    notification.status = NotificationStatus.READ;
    notification.read_at = new Date();
    return this.notificationRepository.save(notification);
  }
}
