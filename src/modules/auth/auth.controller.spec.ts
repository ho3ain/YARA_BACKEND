import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PermissionsService } from './services/permissions.service';

describe('AuthController GET /auth/me — permissions contract (OPS-023)', () => {
  it('returns the live fail-closed permission codes next to the identity', async () => {
    const service = {
      getUserById: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        email: 'ph@x.invalid',
        onboarding_completed: true,
        preferred_language: 'fa',
      }),
    };
    const permissions = {
      loadForUser: jest.fn().mockResolvedValue(['users.manage', 'org.verify']),
    };
    const controller = new AuthController(
      service as unknown as AuthService,
      permissions as unknown as PermissionsService,
    );

    const result = await controller.me({
      sub: 'u-1',
      user_id: 'u-1',
      role: 'pharmacist',
    } as never);

    expect(permissions.loadForUser).toHaveBeenCalledWith('u-1');
    expect(result).toMatchObject({
      user_id: 'u-1',
      email: 'ph@x.invalid',
      role: 'pharmacist',
      permissions: ['users.manage', 'org.verify'],
    });
  });

  it('propagates the empty fail-closed set (no grants / suspended / unknown user)', async () => {
    const service = {
      getUserById: jest.fn().mockResolvedValue({
        user_id: 'u-2',
        email: 's@x.invalid',
        onboarding_completed: false,
        preferred_language: null,
      }),
    };
    const permissions = { loadForUser: jest.fn().mockResolvedValue([]) };
    const controller = new AuthController(
      service as unknown as AuthService,
      permissions as unknown as PermissionsService,
    );

    const result = await controller.me({
      sub: 'u-2',
      user_id: 'u-2',
      role: 'support',
    } as never);

    expect(result.permissions).toEqual([]);
  });
});
