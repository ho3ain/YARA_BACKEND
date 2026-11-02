import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Connection } from '../../../modules/connection/entities/connection.entity';
import { ConnectionStatus } from '../../../modules/connection/enums/connection-status.enum';
import { ConnectionType } from '../../../modules/connection/enums/connection-type.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { UserProfileNotificationPreferences } from '../../../entities/user-profiles/notification-preferences.entity';
import { CaregiverPermission } from '../../../modules/userProfile/enums/caregiver-permission.enum';

/**
 * Result of notification authorization check.
 */
export interface NotificationAuthorizationResult {
  allowed: boolean;
  /** Stable error code when not allowed. */
  errorCode?: 'RELATIONSHIP_REVOKED' | 'PERMISSION_REVOKED' | 'PREFERENCE_DISABLED' | 'SUBJECT_ACCESS_DENIED';
  detail?: string;
}

/**
 * NotificationAuthorizationService — gate for notification delivery.
 *
 * Sending a notification is gated on:
 *   1. Active relationship between actor (caregiver) and subject (patient)
 *   2. The specific RECEIVE_* permission granted on that relationship
 *   3. The recipient's notification preferences not having disabled this channel/type
 *
 * RECEIVE_* permissions are NOT treated as data-view permissions — they only
 * gate whether a notification may be sent, not whether data may be read.
 */
@Injectable()
export class NotificationAuthorizationService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
    @InjectRepository(UserProfileNotificationPreferences)
    private readonly preferencesRepo: Repository<UserProfileNotificationPreferences>,
  ) {}

  /**
   * Check whether a notification of the given type may be sent from a
   * caregiver (actor) to a patient (subject) about the given data type.
   *
   * @param caregiverUserId - the caregiver's auth user id (Actor)
   * @param patientId - the patient's id (Subject)
   * @param receivePermission - the RECEIVE_* permission required (e.g. RECEIVE_ALERTS)
   * @param channel - notification channel (push, sms, email, in_app)
   */
  async authorizeNotification({
    caregiverUserId,
    patientId,
    receivePermission,
    channel = 'push',
  }: {
    caregiverUserId: string;
    patientId: string;
    receivePermission: CaregiverPermission;
    channel?: string;
  }): Promise<NotificationAuthorizationResult> {
    // Resolve caregiver profile
    const caregiver = await this.caregiverRepo.findOne({
      where: { user_id: caregiverUserId },
    });
    if (!caregiver) {
      return {
        allowed: false,
        errorCode: 'SUBJECT_ACCESS_DENIED',
        detail: 'Caregiver profile not found for actor.',
      };
    }

    // Resolve patient
    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
    });
    if (!patient) {
      return {
        allowed: false,
        errorCode: 'SUBJECT_ACCESS_DENIED',
        detail: 'Patient not found.',
      };
    }

    // Self-patients cannot be the subject of a caregiver-originated notification
    if (patient.user_id === caregiverUserId) {
      return {
        allowed: false,
        errorCode: 'SUBJECT_ACCESS_DENIED',
        detail: 'Cannot send caregiver notification to self as subject.',
      };
    }

    // 1. Active relationship check
    const connection = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patient.patient_id,
        acceptor_person_id: caregiver.caregiver_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });

    if (!connection || !connection.isActive()) {
      const reason = connection?.revoked_at
        ? 'RELATIONSHIP_REVOKED'
        : connection?.expires_at && connection.expires_at < new Date()
          ? 'RELATIONSHIP_EXPIRED'
          : 'RELATIONSHIP_REVOKED';
      return {
        allowed: false,
        errorCode: reason as any,
        detail: 'No active caregiver relationship with this patient.',
      };
    }

    // 2. Receive permission check
    const permissions = Array.isArray(connection.permissions)
      ? connection.permissions
      : [];
    if (!permissions.includes(receivePermission)) {
      return {
        allowed: false,
        errorCode: 'PERMISSION_REVOKED',
        detail: `Notification permission '${receivePermission}' is not granted on this relationship.`,
      };
    }

    // 3. Recipient preference check — patient's preferences for this channel
    const prefs = await this.preferencesRepo.findOne({
      where: { user_id: patient.user_id },
    });
    if (prefs && prefs[`${channel}_enabled`] === false) {
      return {
        allowed: false,
        errorCode: 'PREFERENCE_DISABLED',
        detail: `Patient has disabled ${channel} notifications.`,
      };
    }

    return { allowed: true };
  }

  /**
   * Fast-path: check whether any notification may be sent to a patient
   * from a caregiver (used before enqueuing outbox items).
   */
  async canSendAnyNotification({
    caregiverUserId,
    patientId,
  }: {
    caregiverUserId: string;
    patientId: string;
  }): Promise<boolean> {
    const result = await this.authorizeNotification({
      caregiverUserId,
      patientId,
      receivePermission: CaregiverPermission.RECEIVE_REMINDERS,
      channel: 'in_app',
    });
    return result.allowed;
  }
}
