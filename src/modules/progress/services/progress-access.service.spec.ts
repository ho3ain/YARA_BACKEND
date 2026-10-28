import { NotFoundException } from '@nestjs/common';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { ProgressAccessService } from './progress-access.service';

describe('ProgressAccessService.listPersons', () => {
  it('uses PATIENT_PROFILE_REQUIRED when the account has no health subject', async () => {
    const patientRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    const dataSource = {
      getRepository: jest.fn().mockReturnValue(patientRepo),
      query: jest.fn().mockResolvedValue([]),
    };
    const service = new ProgressAccessService({} as never, dataSource as never);
    const actor: AuthenticatedUser = {
      sub: 'user-1',
      user_id: 'user-1',
      role: UserRole.PATIENT,
    };

    let caught: unknown;
    try {
      await service.listPersons(actor);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(NotFoundException);
    expect((caught as NotFoundException).getStatus()).toBe(404);
    expect((caught as NotFoundException).getResponse()).toEqual({
      error_code: 'PATIENT_PROFILE_REQUIRED',
      message: 'No health subject profile is available for this account',
    });
    expect(patientRepo.findOne).toHaveBeenCalledWith({
      where: { user_id: 'user-1' },
    });
  });
});
