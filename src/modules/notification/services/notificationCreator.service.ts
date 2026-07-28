import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from 'src/entities/auth/user.entity';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationTemplate } from 'src/entities/notification/notification-template.entity';

import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';

import { CreateNotificationDto } from '../dto/create-notification.dto';

import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationStatus } from '../enums/notification-status.enum';

import { NotificationPreferencesService } from './notificationPreferences.service';
import { NotificationProducerService } from './notificationProducer.service';
import { NotificationRoutingService } from './notificationRouting.service';

@Injectable()
export class NotificationCreatorService {
  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,

    @InjectRepository(NotificationTemplate)
    private templateRepository: Repository<NotificationTemplate>,

    @InjectRepository(User)
    private userRepository: Repository<User>,

    private preferencesService: NotificationPreferencesService,
    private routingService: NotificationRoutingService,
    private notificationProducer: NotificationProducerService,
  ) {}

  async create(
    dto: CreateNotificationDto & {
      priority?: NotificationPriority;
      type?: NotificationType;
      metadata?: any;
    },
  ): Promise<Notification[]> {
    const {
      user_id,
      template_id,
      custom_subject,
      custom_body,
      channels,
      medication_plan_id,
      patient_medication_id,
      priority = NotificationPriority.MEDIUM,
      type = NotificationType.SYSTEM,
      metadata = null,
    } = dto;

    const user = await this.userRepository.findOne({
      where: { user_id },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    let template: NotificationTemplate | null = null;

    if (template_id) {
      template = await this.templateRepository.findOne({
        where: { template_id },
      });

      if (!template) {
        throw new NotFoundException('Template not found');
      }
    }

    const templateChannels =
      (template?.channels as NotificationChannel[]) ?? [];

    const resolvedChannels =
      channels && channels.length ? channels : templateChannels;

    const finalChannels = [...new Set(resolvedChannels)];

    if (!finalChannels.length) {
      throw new BadRequestException('No channels specified');
    }

    const preferences =
      await this.preferencesService.getUserPreferences(user_id);

    const entities: Notification[] = [];

    for (const channel of finalChannels) {
      const canDispatch =
        channel === NotificationChannel.IN_APP ||
        this.routingService.shouldDispatch(
          preferences,
          channel,
          priority,
          type,
        );

      if (!canDispatch) continue;

      const entity = this.notificationRepository.create({
        user_id,
        template_id: template?.template_id ?? null,
        custom_subject: custom_subject ?? template?.subject ?? null,
        custom_body: custom_body ?? template?.body_template ?? null,
        channel,
        status: NotificationStatus.PENDING,
        medication_plan_id: medication_plan_id ?? null,
        patient_medication_id: patient_medication_id ?? null,
        priority,
        type,
        metadata,
      });

      entities.push(entity);
    }

    if (!entities.length) return [];

    const saved = await this.notificationRepository.save(entities);

    for (const notification of saved) {
      await this.notificationProducer.enqueue(notification.notification_id);
    }

    return saved;
  }
}
