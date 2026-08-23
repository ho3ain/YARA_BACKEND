import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Repository } from 'typeorm';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { AuditService } from '../../audit/services/audit.service';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AdminControlController } from './adminControl.controller';
import { ReminderCoreService } from '../services/reminderCore.service';
import { ReminderSchedulerService } from '../services/reminderScheduler.service';

describe('AdminControlController security', () => {
  it('requires canonical Admin role and auth guards', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminControlController)).toEqual([
      UserRole.ADMIN,
    ]);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminControlController),
    ).toEqual(expect.arrayContaining([JwtAccessGuard, RolesGuard]));
  });

  it('audits the Admin actor and converts delete to non-destructive cancel', async () => {
    const reminder = { reminder_id: 'r1', patient_id: 'p1' } as Reminder;
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const core = { cancelReminder: jest.fn().mockResolvedValue(reminder) };
    const controller = new AdminControlController(
      {
        findOne: jest.fn().mockResolvedValue(reminder),
      } as unknown as Repository<Reminder>,
      core as unknown as ReminderCoreService,
      {} as ReminderSchedulerService,
      audit as unknown as AuditService,
    );

    await controller.deleteAsCancel(
      { sub: 'admin1', user_id: 'admin1', role: UserRole.ADMIN },
      'r1',
    );

    expect(core.cancelReminder).toHaveBeenCalledWith(reminder);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMIN_DELETE_AS_CANCEL',
        userId: 'admin1',
      }),
    );
  });
});
