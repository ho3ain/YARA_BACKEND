import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { AiVoiceCallService } from './aiVoiceCall.service';
import { AiVoiceCallProvider } from '../providers/aiVoiceCallProvider.service';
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

describe('AiVoiceCallService & AiVoiceCallProvider', () => {
  let service: AiVoiceCallService;
  let provider: AiVoiceCallProvider;
  let voiceCallLogRepo: jest.Mocked<Repository<AiVoiceCallLog>>;
  let notificationRepo: jest.Mocked<Repository<Notification>>;

  beforeEach(async () => {
    const mockVoiceCallLogRepo = {
      create: jest.fn().mockImplementation((dto) => ({
        id: 'voice-log-1',
        ...dto,
      })),
      save: jest.fn().mockImplementation(async (log) => ({
        id: 'voice-log-1',
        ...log,
      })),
      find: jest.fn().mockResolvedValue([]),
    };

    const mockNotificationRepo = {
      create: jest.fn().mockImplementation((dto) => ({
        notification_id: 'notif-voice-1',
        ...dto,
      })),
      save: jest.fn().mockImplementation(async (notif) => ({
        notification_id: 'notif-voice-1',
        ...notif,
      })),
    };

    const mockConfigService = {
      get: jest.fn().mockReturnValue('mock-val'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiVoiceCallService,
        AiVoiceCallProvider,
        {
          provide: getRepositoryToken(AiVoiceCallLog),
          useValue: mockVoiceCallLogRepo,
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: mockNotificationRepo,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<AiVoiceCallService>(AiVoiceCallService);
    provider = module.get<AiVoiceCallProvider>(AiVoiceCallProvider);
    voiceCallLogRepo = module.get(getRepositoryToken(AiVoiceCallLog));
    notificationRepo = module.get(getRepositoryToken(Notification));
  });

  describe('AiVoiceCallProvider', () => {
    it('returns REJECTED when recipient phone number is missing', async () => {
      const notif = {
        notification_id: 'test-1',
        metadata: {},
      } as unknown as Notification;

      const result = await provider.send(notif);
      expect(result.status).toBe('REJECTED');
      expect(result.error_code).toBe('MISSING_PHONE_NUMBER');
    });

    it('returns ACCEPTED with call SID when phone is provided', async () => {
      const notif = {
        notification_id: 'test-2',
        metadata: { recipient_phone: '09121112233' },
      } as unknown as Notification;

      const result = await provider.send(notif);
      expect(result.status).toBe('ACCEPTED');
      expect(result.provider_message_id).toBeDefined();
    });
  });

  describe('AiVoiceCallService', () => {
    it('creates notification and voice call log for companion escalation', async () => {
      const result = await service.dispatchCompanionEscalationCall({
        companionUserId: 'user-companion-1',
        companionPhone: '09123456789',
        patientId: 'patient-1',
        patientName: 'سارا رضایی',
        reason: 'عدم ثبت مصرف داروی متفورمین',
        medicationTitle: 'قرص متفورمین ۵۰۰',
        scheduledTime: '08:00',
        idempotencyKey: 'idem-escalate-1',
      });

      expect(result.callLogId).toBe('voice-log-1');
      expect(result.status).toBe(AiVoiceCallStatus.INITIATED);
      expect(result.notificationId).toBe('notif-voice-1');

      expect(notificationRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-companion-1',
          patient_id: 'patient-1',
          channel: NotificationChannel.AI_VOICE_CALL,
          type: NotificationType.ESCALATION,
          priority: NotificationPriority.URGENT,
        }),
      );

      expect(voiceCallLogRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-companion-1',
          patient_id: 'patient-1',
          phone_number: '09123456789',
          call_status: AiVoiceCallStatus.INITIATED,
        }),
      );
    });
  });
});
