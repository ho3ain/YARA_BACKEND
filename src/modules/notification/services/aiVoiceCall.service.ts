import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AiVoiceCallLog,
  AiVoiceCallStatus,
} from '../../../entities/notification/ai-voice-call-log.entity';
import {
  Notification,
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationStatus } from '../enums/notification-status.enum';
import { AiVoiceCallProvider } from '../providers/aiVoiceCallProvider.service';

export interface DispatchCompanionEscalationParams {
  companionUserId: string;
  companionPhone: string;
  patientId: string;
  patientName: string;
  reason: string;
  medicationTitle?: string;
  scheduledTime?: string;
  idempotencyKey?: string;
}

@Injectable()
export class AiVoiceCallService {
  private readonly logger = new Logger(AiVoiceCallService.name);

  constructor(
    @InjectRepository(AiVoiceCallLog)
    private readonly voiceCallLogRepo: Repository<AiVoiceCallLog>,
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    private readonly voiceProvider: AiVoiceCallProvider,
  ) {}

  /**
   * Dispatches an automated AI Voice Call to a designated companion
   * when critical treatment management alerts or missed doses occur.
   */
  async dispatchCompanionEscalationCall(
    params: DispatchCompanionEscalationParams,
  ): Promise<{ callLogId: string; status: AiVoiceCallStatus; notificationId: string }> {
    this.logger.log(
      `[AiVoiceCallService] Dispatching escalation call to companion ${params.companionUserId} (${params.companionPhone}) for patient ${params.patientId}`,
    );

    const callSubject = `هشدار مراقبتی: ${params.patientName} — ${params.reason}`;
    const callBody = `سلام، این یک تماس خودکار از سامانه هوشمند سلامت یارا است. با توجه به عدم تأیید مصرف داروی «${params.medicationTitle || 'تجویزشده'}» توسط ${params.patientName} در موعد مقرر، لطفاً وضعیت بیمار را بررسی نمایید.`;

    // 1. Create canonical notification row
    const notification = this.notificationRepo.create({
      user_id: params.companionUserId,
      patient_id: params.patientId,
      channel: NotificationChannel.AI_VOICE_CALL,
      type: NotificationType.ESCALATION,
      priority: NotificationPriority.URGENT,
      status: NotificationStatus.PENDING,
      custom_subject: callSubject,
      custom_body: callBody,
      idempotency_key: params.idempotencyKey || null,
      metadata: {
        recipient_phone: params.companionPhone,
        patient_name: params.patientName,
        escalation_reason: params.reason,
        medication_title: params.medicationTitle,
        scheduled_time: params.scheduledTime,
      },
    });

    const savedNotification = await this.notificationRepo.save(notification);

    // 2. Dispatch via provider
    const providerResult = await this.voiceProvider.send(savedNotification);

    // 3. Create Voice Call Log
    const callStatus =
      providerResult.status === 'ACCEPTED' || providerResult.status === 'DELIVERED'
        ? AiVoiceCallStatus.INITIATED
        : AiVoiceCallStatus.FAILED;

    const log = this.voiceCallLogRepo.create({
      notification_id: savedNotification.notification_id,
      user_id: params.companionUserId,
      patient_id: params.patientId,
      phone_number: params.companionPhone,
      call_status: callStatus,
      call_sid: providerResult.provider_message_id || null,
      prompt_template: 'companion_treatment_escalation_fa_v1',
      dialogue_context: {
        patient_name: params.patientName,
        reason: params.reason,
        medication: params.medicationTitle,
      },
      patient_escalation_reason: params.reason,
    });

    const savedLog = await this.voiceCallLogRepo.save(log);

    // 4. Update notification status
    savedNotification.status =
      callStatus === AiVoiceCallStatus.INITIATED
        ? NotificationStatus.DELIVERED
        : NotificationStatus.FAILED;
    savedNotification.sent_at = new Date();
    await this.notificationRepo.save(savedNotification);

    return {
      callLogId: savedLog.id,
      status: savedLog.call_status,
      notificationId: savedNotification.notification_id,
    };
  }

  /**
   * Retrieves call logs for a specific patient or companion.
   */
  async getCallLogsForPatient(patientId: string): Promise<AiVoiceCallLog[]> {
    return this.voiceCallLogRepo.find({
      where: { patient_id: patientId },
      order: { created_at: 'DESC' },
      take: 50,
    });
  }
}
