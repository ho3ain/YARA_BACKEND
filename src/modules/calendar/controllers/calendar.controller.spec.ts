import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { CalendarController } from './calendar.controller';

/**
 * Permission-matrix checks for `GET /calendar/month` (contract API-002
 * §3.1, owner decisions a+b): route metadata (roles, guards) and delegation.
 */
describe('CalendarController', () => {
  const reflector = new Reflector();
  let controller: CalendarController;
  const serviceMock = { getMonthForActor: jest.fn().mockResolvedValue({}) };
  const actor = { user_id: 'actor-user-id' } as never;

  beforeEach(() => {
    controller = new CalendarController(serviceMock as never);
    serviceMock.getMonthForActor.mockClear();
  });

  it('restricts the route to patient and caregiver only (decision b)', () => {
    const roles = reflector.get<string[]>(ROLES_KEY, CalendarController);
    expect(roles).toEqual(['patient', 'caregiver']);
  });

  it('applies JwtAccessGuard and RolesGuard like the reminder-core pattern', () => {
    const guards = reflector.get(
      GUARDS_METADATA,
      CalendarController,
    ) as Array<new (...args: never[]) => unknown>;
    expect(guards).toBeDefined();
    expect(guards.map((g) => g.name)).toEqual(
      expect.arrayContaining([JwtAccessGuard.name, RolesGuard.name]),
    );
  });

  it('delegates month and patient_id to the service', async () => {
    await controller.month(actor, { month: '2027-01', patient_id: 'pid-1' });
    expect(serviceMock.getMonthForActor).toHaveBeenCalledWith(
      actor,
      '2027-01',
      'pid-1',
    );
  });

  it('delegates without patient_id when omitted (self-patient)', async () => {
    await controller.month(actor, { month: '2027-02' });
    expect(serviceMock.getMonthForActor).toHaveBeenCalledWith(
      actor,
      '2027-02',
      undefined,
    );
  });
});
