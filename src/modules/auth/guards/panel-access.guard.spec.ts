import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

import { UserRole } from '../enums/user-role.enum';
import { PANEL_ACCESS_DENIED_CODE } from '../panel-access';
import { PanelAccessGuard } from './panel-access.guard';

function contextWith(user?: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('PanelAccessGuard', () => {
  const guard = new PanelAccessGuard();

  it.each([UserRole.PATIENT, UserRole.CAREGIVER])(
    'rejects %s with the stable Panel denial code',
    (role) => {
      expect(() =>
        guard.canActivate(
          contextWith({ user_id: 'u-1', sub: 'u-1', role }),
        ),
      ).toThrow(ForbiddenException);

      try {
        guard.canActivate(contextWith({ user_id: 'u-1', role }));
      } catch (error) {
        expect((error as ForbiddenException).getResponse()).toEqual({
          message: 'This account is not allowed to access the operations panel',
          error_code: PANEL_ACCESS_DENIED_CODE,
        });
      }
    },
  );

  it('fails closed for an unknown role and for a missing identity', () => {
    expect(() =>
      guard.canActivate(contextWith({ user_id: 'u-1', role: 'unknown' })),
    ).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextWith())).toThrow(
      UnauthorizedException,
    );
  });

  it.each([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPPORT, UserRole.DOCTOR, UserRole.PHARMACIST])(
    'allows staff role %s',
    (role) => {
      expect(
        guard.canActivate(contextWith({ user_id: 'u-1', role })),
      ).toBe(true);
    },
  );
});
