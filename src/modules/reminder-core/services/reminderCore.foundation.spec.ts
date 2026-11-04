import { ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ReminderExecution } from '../../../entities/reminder/reminder-execution.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderEventService } from './reminderEvent.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';
import { User } from 'src/entities/auth/user.entity';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };

function setup(accessError?: Error, patientTimezone = 'Asia/Tehran') {
  const reminderRepo = {
    create: jest.fn((value: Reminder) => value),
    save: jest.fn((value: Reminder) =>
      Promise.resolve({ ...value, reminder_id: 'r1' }),
    ),
    findOne: jest.fn(),
  };
  const patientRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        patientTimezone
          ? { patient_id: 'p1', timezone: patientTimezone }
          : null,
      ),
  };
  const occurrences = {
    generateRange: jest.fn().mockResolvedValue(1),
    cancelFuture: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const patientAccess = {
    resolvePatientForActor: accessError
      ? jest.fn().mockRejectedValue(accessError)
      : jest.fn().mockResolvedValue({ patient_id: 'p1' }),
  };
  const service = new ReminderCoreService(
    reminderRepo as unknown as Repository<Reminder>,
    {} as Repository<ReminderExecution>,
    patientRepo as unknown as Repository<Patient>,
    {} as Repository<User>,
    {} as ReminderEventService,
    occurrences as unknown as ReminderOccurrenceService,
    patientAccess as unknown as PatientAccessService,
  );
  return { service, reminderRepo, patientRepo, occurrences, patientAccess };
}

const createDto = {
  patient_id: 'p1',
  entity_type: ReminderEntityType.MEDICATION,
  entity_id: '11111111-1111-4111-8111-111111111111',
  schedule_config: { type: 'daily', hour: 8 },
};

describe('ReminderCoreService ownership and lifecycle', () => {
  it('creates a self Reminder with distinct Patient and Actor', async () => {
    const { service, reminderRepo } = setup();
    const result = await service.createForActor(actor, createDto);

    expect(result.patient_id).toBe('p1');
    expect(result.created_by_user_id).toBe('u1');
    expect(result.status).toBe(ReminderStatus.ACTIVE);
    expect(reminderRepo.save).toHaveBeenCalled();
  });

  it('supports authorized caregiver creation through PatientAccessService', async () => {
    const caregiver = {
      sub: 'u2',
      user_id: 'u2',
      role: UserRole.CAREGIVER,
    };
    const { service, patientAccess } = setup();
    await service.createForActor(caregiver, createDto);
    expect(patientAccess.resolvePatientForActor).toHaveBeenCalledWith(
      caregiver,
      'p1',
      'manage_reminders',
    );
  });

  it('rejects an unauthorized actor before persistence', async () => {
    const { service, reminderRepo } = setup(new ForbiddenException());
    await expect(service.createForActor(actor, createDto)).rejects.toThrow(
      ForbiddenException,
    );
    expect(reminderRepo.save).not.toHaveBeenCalled();
  });

  it('pauses idempotently and preserves occurrence history', async () => {
    const reminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      status: ReminderStatus.PAUSED,
      is_active: false,
    } as Reminder;
    const { service, reminderRepo, occurrences } = setup();
    reminderRepo.findOne.mockResolvedValue(reminder);

    await expect(service.pauseForActor(actor, 'r1')).resolves.toBe(reminder);
    expect(occurrences.cancelFuture).not.toHaveBeenCalled();
  });

  it('cancel stops future scheduling without deleting Reminder', async () => {
    const reminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      status: ReminderStatus.ACTIVE,
      is_active: true,
    } as Reminder;
    const { service, reminderRepo, occurrences } = setup();
    reminderRepo.findOne.mockResolvedValue(reminder);

    const result = await service.cancelForActor(actor, 'r1');
    expect(result.status).toBe(ReminderStatus.CANCELLED);
    expect(occurrences.cancelFuture).toHaveBeenCalledWith('r1');
    expect(reminderRepo.save).toHaveBeenCalled();

    await expect(service.cancelForActor(actor, 'r1')).resolves.toEqual(
      expect.objectContaining({ status: ReminderStatus.CANCELLED }),
    );
  });

  it('resume regenerates future occurrences without changing history', async () => {
    const reminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      status: ReminderStatus.PAUSED,
      is_active: false,
      schedule_config: {
        type: 'once_daily',
        start_at: '2026-08-23T00:00:00Z',
        times: ['08:00:00'],
      },
      timezone: 'UTC',
    } as Reminder;
    const { service, reminderRepo, occurrences } = setup();
    reminderRepo.findOne.mockResolvedValue(reminder);

    const result = await service.resumeForActor(actor, 'r1');
    expect(result.status).toBe(ReminderStatus.ACTIVE);
    expect(occurrences.generateRange).toHaveBeenCalled();
    expect(occurrences.cancelFuture).not.toHaveBeenCalled();
  });

  it('technical dispatch does not complete the Reminder schedule', async () => {
    const activeReminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      status: ReminderStatus.ACTIVE,
      schedule_config: {
        type: 'once_daily',
        start_at: '2026-08-23T00:00:00Z',
        times: ['08:00:00'],
      },
      timezone: 'UTC',
      execution_count: 0,
    } as Reminder;
    const executionRepo = {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((value: ReminderExecution) => value),
      save: jest.fn((value: ReminderExecution) =>
        Promise.resolve({ ...value, execution_id: 'e1' }),
      ),
    };
    const occurrenceService = {
      markDispatched: jest.fn(),
      releaseClaim: jest.fn(),
    };
    const reminderRepo = {
      findOne: jest.fn().mockResolvedValue(activeReminder),
      save: jest.fn((value) => Promise.resolve(value)),
    };
    const service = new ReminderCoreService(
      reminderRepo as unknown as Repository<Reminder>,
      executionRepo as unknown as Repository<ReminderExecution>,
      {} as unknown as Repository<Patient>,
      {} as unknown as Repository<User>,
      {
        emitReminder: jest.fn().mockResolvedValue({}),
      } as unknown as ReminderEventService,
      occurrenceService as unknown as ReminderOccurrenceService,
      {} as PatientAccessService,
    );

    await service.triggerOccurrence({
      occurrence_id: 'o1',
      reminder_id: 'r1',
      patient_id: 'p1',
      due_at: new Date('2026-08-23T08:00:00Z'),
    } as ReminderOccurrence);

    expect(activeReminder.status).toBe(ReminderStatus.ACTIVE);
    expect(occurrenceService.markDispatched).toHaveBeenCalledWith('o1');
  });

  it('edit cancels only future due items then regenerates the new schedule', async () => {
    const reminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      status: ReminderStatus.ACTIVE,
      is_active: true,
      schedule_config: {
        type: 'once_daily',
        start_at: '2026-08-23T00:00:00Z',
        times: ['08:00:00'],
      },
      timezone: 'UTC',
    } as Reminder;
    const { service, reminderRepo, occurrences } = setup();
    reminderRepo.findOne.mockResolvedValue(reminder);

    await service.updateForActor(actor, 'r1', {
      schedule_config: { type: 'daily', hour: 9 },
    });
    expect(occurrences.cancelFuture).toHaveBeenCalledWith(
      'r1',
      expect.any(Date),
    );
    expect(occurrences.generateRange).toHaveBeenCalled();
  });
});
