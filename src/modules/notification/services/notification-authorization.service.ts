import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  Notification,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationPreferences } from '../../../entities/notification/notification-preferences.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';

export interface NotificationAuthorizationResult {
  allowed: boolean;
  errorCode?: string;
  detail?: string;
}

type DeliveryContext = Pick<
  Notification,
  'user_id' | 'patient_id' | 'channel' | 'type'
>;

/** Uses the same live Connection + relationship-consent boundary as treatment. */
@Injectable()
export class NotificationAuthorizationService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(NotificationPreferences)
    private readonly preferencesRepo: Repository<NotificationPreferences>,
    private readonly patientAccess: PatientAccessService,
  ) {}

  async authorizeDelivery(
    notification: DeliveryContext,
    manager?: EntityManager,
  ): Promise<NotificationAuthorizationResult> {
    const patients = manager?.getRepository(Patient) ?? this.patientRepo;
    const prefsRepo =
      manager?.getRepository(NotificationPreferences) ?? this.preferencesRepo;
    const prefs = await prefsRepo.findOne({
      where: { user_id: notification.user_id },
    });
    const enabled =
      notification.channel === NotificationChannel.PUSH
        ? (prefs?.push_enabled ?? true)
        : notification.channel === NotificationChannel.EMAIL
          ? (prefs?.email_enabled ?? true)
          : notification.channel === NotificationChannel.SMS
            ? (prefs?.sms_enabled ?? false)
            : notification.channel === NotificationChannel.IN_APP
              ? (prefs?.in_app_enabled ?? true)
              : false;
    if (!enabled) return { allowed: false, errorCode: 'PREFERENCE_DISABLED' };

    if (!notification.patient_id) {
      return notification.type === NotificationType.REMINDER ||
        notification.type === NotificationType.ESCALATION
        ? { allowed: false, errorCode: 'SUBJECT_ACCESS_DENIED' }
        : { allowed: true };
    }
    const patient = await patients.findOne({
      where: { patient_id: notification.patient_id },
    });
    if (!patient) return { allowed: false, errorCode: 'SUBJECT_ACCESS_DENIED' };
    if (patient.user_id === notification.user_id) return { allowed: true };

    // A notification recipient needs an independent RECEIVE grant. There is no
    // follow-up type in the current enum; unknown non-self clinical types fail closed.
    const required =
      notification.type === NotificationType.REMINDER
        ? CaregiverPermission.RECEIVE_REMINDERS
        : notification.type === NotificationType.ESCALATION
          ? CaregiverPermission.RECEIVE_ALERTS
          : null;
    if (!required)
      return { allowed: false, errorCode: 'SUBJECT_ACCESS_DENIED' };

    try {
      if (manager) {
        // Locks Connection and consent until the provider call returns. A revoke
        // that wins first blocks dispatch; one that loses waits for this attempt.
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          notification.user_id,
          required,
        );
      } else {
        await this.patientAccess.resolvePatientForActor(
          {
            sub: notification.user_id,
            user_id: notification.user_id,
            role: UserRole.CAREGIVER,
          },
          patient.patient_id,
          required,
        );
      }
      return { allowed: true };
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      const response = error.getResponse();
      return {
        allowed: false,
        errorCode:
          typeof response === 'object' && 'error_code' in response
            ? String(response.error_code)
            : 'SUBJECT_ACCESS_DENIED',
      };
    }
  }

  async authorizeNotification(input: {
    caregiverUserId: string;
    patientId: string;
    receivePermission: CaregiverPermission;
    channel?: string;
  }): Promise<NotificationAuthorizationResult> {
    const type =
      input.receivePermission === CaregiverPermission.RECEIVE_REMINDERS
        ? NotificationType.REMINDER
        : input.receivePermission === CaregiverPermission.RECEIVE_ALERTS
          ? NotificationType.ESCALATION
          : null;
    if (!type) return { allowed: false, errorCode: 'PERMISSION_REVOKED' };
    return this.authorizeDelivery({
      user_id: input.caregiverUserId,
      patient_id: input.patientId,
      channel: (input.channel ??
        NotificationChannel.PUSH) as NotificationChannel,
      type,
    });
  }

  async canSendAnyNotification(input: {
    caregiverUserId: string;
    patientId: string;
  }): Promise<boolean> {
    return (
      await this.authorizeNotification({
        ...input,
        receivePermission: CaregiverPermission.RECEIVE_REMINDERS,
        channel: NotificationChannel.IN_APP,
      })
    ).allowed;
  }
}
