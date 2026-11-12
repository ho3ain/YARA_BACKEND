import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';

import { User } from 'src/entities/auth/user.entity';
import { Patient } from 'src/entities/user-profiles/patient.entity';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationTemplate } from 'src/entities/notification/notification-template.entity';

import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';

import { CreateNotificationDto } from '../dto/create-notification.dto';

import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationStatus } from '../enums/notification-status.enum';
import { renderMessage } from 'src/common/i18n/message-catalog';

import { NotificationPreferencesService } from './notificationPreferences.service';
import { NotificationProducerService } from './notificationProducer.service';
import { NotificationRoutingService } from './notificationRouting.service';
import { NotificationAuthorizationService } from './notification-authorization.service';

// OPS-101 — runtime copy comes from the message catalog (product-default
// language at creation; the app renders stored content).
const NEUTRAL_SUBJECT = () =>
  renderMessage(null, 'notification.reminder.subject');
const NEUTRAL_BODY = () => renderMessage(null, 'notification.reminder.body');

/**
 * Notification Creator (NOT-001..006).
 *
 * Responsibilities:
 *   - Validate inputs.
 *   - Resolve Actor (User) and Subject (Patient) (NOT-004).
 *   - Enforce idempotency via `idempotency_key` (NOT-005).
 *   - Build canonical Notification rows with explicit FK references.
 *   - Hand off to the queue for atomic-claim dispatch.
 */
@Injectable()
export class NotificationCreatorService {
  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(NotificationTemplate)
    private templateRepository: Repository<NotificationTemplate>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(Patient)
    private patientRepository: Repository<Patient>,
    private preferencesService: NotificationPreferencesService,
    private routingService: NotificationRoutingService,
    private notificationProducer: NotificationProducerService,
    private readonly authorization: NotificationAuthorizationService,
  ) {}

  /**
   * When the name is unknown we do not scrub the template: a half-redacted
   * sentence still reveals that this medication exists, so the neutral text is
   * the honest answer.
   */
  private applyMedicationNamePrivacy(input: {
    type: NotificationType;
    metadata: Record<string, unknown> | null;
    preferences: { hide_medication_name?: boolean } | null;
    subject: string | null;
    body: string | null;
  }): { subject: string | null; body: string | null } {
    if (input.type !== NotificationType.REMINDER) {
      return { subject: input.subject, body: input.body };
    }
    if (input.preferences?.hide_medication_name !== true) {
      return { subject: input.subject, body: input.body };
    }
    const name =
      typeof input.metadata?.medication_name === 'string'
        ? input.metadata.medication_name.trim()
        : '';
    if (!name) {
      return { subject: NEUTRAL_SUBJECT(), body: NEUTRAL_BODY() };
    }
    const scrub = (text: string | null): string | null =>
      text == null
        ? null
        : text
            .split(name)
            .join(renderMessage(null, 'notification.medication.redacted'));
    return { subject: scrub(input.subject), body: scrub(input.body) };
  }

  async create(
    dto: CreateNotificationDto & {
      priority?: NotificationPriority;
      type?: NotificationType;
      metadata?: Record<string, unknown>;
      patient_id?: string | null;
      reminder_id?: string | null;
      reminder_occurrence_id?: string | null;
      medication_plan_id?: string | null;
      patient_medication_id?: string | null;
      symptom_plan_id?: string | null;
      activity_plan_id?: string | null;
      measurement_plan_id?: string | null;
      idempotency_key?: string | null;
    },
  ): Promise<Notification[]> {
    const {
      user_id,
      template_id,
      custom_subject,
      custom_body,
      channels,
      priority = NotificationPriority.MEDIUM,
      type = NotificationType.SYSTEM,
      metadata = null,
      patient_id = null,
      reminder_id = null,
      reminder_occurrence_id = null,
      medication_plan_id = null,
      patient_medication_id = null,
      symptom_plan_id = null,
      activity_plan_id = null,
      measurement_plan_id = null,
      idempotency_key = null,
    } = dto;

    const user = await this.userRepository.findOne({ where: { user_id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    let patient: Patient | null = null;
    if (patient_id) {
      patient = await this.patientRepository.findOne({
        where: { patient_id },
      });
      if (!patient) {
        throw new NotFoundException('Patient not found');
      }
    } else if (type === NotificationType.REMINDER) {
      throw new BadRequestException(
        'Clinical notifications (REMINDER) must reference a patient_id',
      );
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

    // SET-021 `hide_medication_name` («نهفتن نام دارو»). Redaction happens here, in the one place that
    // builds the payload, so no channel can leak the name — IN_APP included,
    // because that text is rendered on the Today screen and in share previews.
    const resolved = this.applyMedicationNamePrivacy({
      type,
      metadata,
      preferences,
      subject: custom_subject ?? template?.subject ?? null,
      body: custom_body ?? template?.body_template ?? null,
    });

    const entities: Notification[] = [];

    for (const channel of finalChannels) {
      const permission = await this.authorization.authorizeDelivery({
        user_id,
        patient_id: patient?.patient_id ?? null,
        channel,
        type,
      });
      if (!permission.allowed) continue;
      if (channel === NotificationChannel.IN_APP) {
        // IN_APP: persist with status=PENDING (app will mark READ).
        const entity = this.notificationRepository.create({
          user_id,
          patient_id: patient?.patient_id ?? null,
          template_id: template?.template_id ?? null,
          custom_subject: resolved.subject,
          custom_body: resolved.body,
          channel,
          status: NotificationStatus.PENDING,
          priority,
          type,
          metadata,
          reminder_id,
          reminder_occurrence_id,
          medication_plan_id,
          patient_medication_id,
          symptom_plan_id,
          activity_plan_id,
          measurement_plan_id,
          idempotency_key: idempotency_key ? `${idempotency_key}-in_app` : null,
        });
        entities.push(entity);
        continue;
      }

      const canDispatch = this.routingService.shouldDispatch(
        preferences,
        channel,
        priority,
        type,
      );
      if (!canDispatch) continue;

      const entity = this.notificationRepository.create({
        user_id,
        patient_id: patient?.patient_id ?? null,
        template_id: template?.template_id ?? null,
        custom_subject: resolved.subject,
        custom_body: resolved.body,
        channel,
        status: NotificationStatus.PENDING,
        priority,
        type,
        metadata,
        reminder_id,
        reminder_occurrence_id,
        medication_plan_id,
        patient_medication_id,
        symptom_plan_id,
        activity_plan_id,
        measurement_plan_id,
        idempotency_key: idempotency_key
          ? `${idempotency_key}-${channel}`
          : null,
      });
      entities.push(entity);
    }

    if (!entities.length) return [];

    // Idempotency: if any entity has an idempotency_key that already
    // exists, skip it.
    const filtered: Notification[] = [];
    for (const e of entities) {
      if (!e.idempotency_key) {
        filtered.push(e);
        continue;
      }
      const existing = await this.notificationRepository.findOne({
        where: { idempotency_key: e.idempotency_key },
      });
      if (!existing) filtered.push(e);
    }
    if (!filtered.length) return [];

    let saved: Notification[];
    try {
      saved = await this.notificationRepository.save(filtered);
    } catch (error) {
      // OPS-044: the SELECT-skip above cannot stop a true concurrent
      // double-insert. UQ_notification_idempotency_key (partial unique) is
      // the canonical at-most-once backstop: the race loser reports the
      // event as already-created — never a second row.
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string } | undefined)?.code === '23505'
      ) {
        return [];
      }
      throw error;
    }

    for (const notification of saved) {
      if (notification.channel !== NotificationChannel.IN_APP) {
        await this.notificationProducer.enqueue(notification.notification_id);
      }
    }
    return saved;
  }
}
