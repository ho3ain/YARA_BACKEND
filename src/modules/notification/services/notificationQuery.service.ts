import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';
import { FilterNotificationDto } from '../dto/filter-notification.dto';
import { NotificationStatus } from '../enums/notification-status.enum';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import { NotificationAuthorizationService } from './notification-authorization.service';

@Injectable()
export class NotificationQueryService {
  constructor(
    @InjectRepository(NotificationEntity)
    private notificationRepository: Repository<NotificationEntity>,
    private readonly authorization: NotificationAuthorizationService,
  ) {}

  /** Visibility is rechecked on every in-app query, not only at enqueue. */
  private requireCurrentVisibility(qb: SelectQueryBuilder<NotificationEntity>) {
    const needed = `CASE WHEN n.type = 'REMINDER' THEN 'receive_reminders'
      WHEN n.type = 'ESCALATION' THEN 'receive_alerts' ELSE NULL END`;
    return qb.andWhere(
      `(
      (n.patient_id IS NULL AND n.type NOT IN ('REMINDER', 'ESCALATION'))
      OR EXISTS (SELECT 1 FROM user_profiles.patients p
                  WHERE p.patient_id = n.patient_id AND p.user_id = n.user_id)
      OR EXISTS (
        SELECT 1 FROM connections c
        JOIN user_profiles.patients p ON p.patient_id = c.target_person_id
        JOIN user_profiles.caregivers cg ON cg.caregiver_id = c.acceptor_person_id
        JOIN user_profiles.relationship_consents rc ON rc.relationship_id = c.id
         AND rc.status = 'granted' AND rc.policy_version = :consentVersion
         AND rc.subject_user_id = p.user_id AND rc.actor_user_id = n.user_id
        WHERE c.connection_type = 'caregiver' AND c.target_person_id = n.patient_id
          AND c.requester_person_id = n.patient_id AND c.acceptor_account_id = n.user_id
          AND cg.user_id = n.user_id AND c.status = 'active' AND c.revoked_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at > now())
          AND EXISTS (SELECT 1 FROM unnest(string_to_array(c.permissions, ',')) grant_value
                       WHERE lower(trim(grant_value)) = (${needed}))
          AND EXISTS (SELECT 1 FROM unnest(rc.permission_snapshot) consent_value
                       WHERE lower(trim(consent_value)) = (${needed}))
      )
    )`,
      { consentVersion: CURRENT_POLICY_VERSION },
    );
  }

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

    const qb = this.requireCurrentVisibility(
      this.notificationRepository.createQueryBuilder('n'),
    );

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
    const decision = await this.authorization.authorizeDelivery(notification);
    if (!decision.allowed)
      throw new NotFoundException('Notification not found');
    return notification;
  }

  async getUnreadCount(userId: string) {
    const qb = this.requireCurrentVisibility(
      this.notificationRepository.createQueryBuilder('n'),
    );
    const unreadCount = await qb
      .andWhere('n.user_id = :userId', { userId })
      .andWhere('n.status <> :read', { read: NotificationStatus.READ })
      .getCount();
    return { unreadCount };
  }
}
