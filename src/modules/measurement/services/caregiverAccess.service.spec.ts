import { ForbiddenException } from '@nestjs/common';
import { CaregiverAccessService } from './caregiverAccess.service';

describe('legacy measurement caregiver helper', () => {
  it('fails closed because profile IDs cannot prove actor, permission or consent', async () => {
    await expect(
      new CaregiverAccessService().assertAccess('caregiver', 'patient'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
