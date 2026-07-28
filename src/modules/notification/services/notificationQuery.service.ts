import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not } from 'typeorm';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';
import { FilterNotificationDto } from '../dto/filter-notification.dto';
import { NotificationStatus } from '../enums/notification-status.enum';

@Injectable()
export class NotificationQueryService {
  constructor(
    @InjectRepository(NotificationEntity)
    private notificationRepository: Repository<NotificationEntity>,
  ) {}

  async findAll(filterDto: FilterNotificationDto) {
    const {
      user_id,
      status,
      start_date,
      end_date,
      page = 1,
      limit = 20,
    } = filterDto;

    const safeLimit = Math.min(limit, 100);

    const qb = this.notificationRepository.createQueryBuilder('n');

    if (user_id) qb.andWhere('n.user_id = :user_id', { user_id });

    if (status) qb.andWhere('n.status = :status', { status });

    if (start_date && end_date) {
      qb.andWhere('n.created_at BETWEEN :start AND :end', {
        start: start_date,
        end: end_date,
      });
    }

    qb.orderBy('n.created_at', 'DESC')
      .skip((page - 1) * safeLimit)
      .take(safeLimit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      total,
      page,
      limit: safeLimit,
    };
  }

  async findOne(id: string): Promise<NotificationEntity> {
    const notification = await this.notificationRepository.findOne({
      where: { notification_id: id },
    });

    if (!notification) throw new NotFoundException('Notification not found');

    return notification;
  }

  async getUnreadCount(userId: string) {
    const unreadCount = await this.notificationRepository.count({
      where: {
        user_id: userId,
        status: Not(NotificationStatus.READ),
      },
    });

    return { unreadCount };
  }
}
