import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import type { Request } from 'express';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PANEL_ACCESS_DENIED_CODE } from './panel-access';
import { PermissionsService } from './services/permissions.service';

const request = {
  ip: '127.0.0.1',
  headers: { 'user-agent': 'panel-test' },
} as Request;

describe('AuthController Panel auth boundaries', () => {
  it('denies a mobile-only role before creating a session or tokens', async () => {
    const service = {
      validateUser: jest.fn().mockResolvedValue({ role: 'patient' }),
      login: jest.fn(),
    };
    const controller = new AuthController(
      service as unknown as AuthService,
      {} as PermissionsService,
    );

    await expect(
      controller.panelLogin(
        { email: 'patient@example.com', password: 'Password1!' },
        request,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.login).not.toHaveBeenCalled();
  });

  it('uses the panel-only refresh option and the shared live identity', async () => {
    const service = {
      refreshToken: jest.fn().mockResolvedValue({ access_token: 'a' }),
      getUserById: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        email: 'doctor@example.com',
        onboarding_completed: true,
        preferred_language: 'fa',
        must_change_password: false,
      }),
    };
    const permissions = { loadForUser: jest.fn().mockResolvedValue(['doctor.patients.view']) };
    const controller = new AuthController(
      service as unknown as AuthService,
      permissions as unknown as PermissionsService,
    );

    await controller.panelRefresh({ refresh_token: 'refresh-1' }, request);
    expect(service.refreshToken).toHaveBeenCalledWith(
      'refresh-1',
      request.ip,
      'panel-test',
      { panelOnly: true },
    );

    const identity = await controller.panelMe({
      sub: 'u-1',
      user_id: 'u-1',
      role: 'doctor',
    } as never);
    expect(identity).toMatchObject({
      user_id: 'u-1',
      role: 'doctor',
      permissions: ['doctor.patients.view'],
      workspaces: ['doctor'],
    });
  });
});

describe('AuthService Panel refresh current-role check', () => {
  const originalAccessSecret = process.env.JWT_ACCESS_SECRET;
  const originalRefreshSecret = process.env.JWT_REFRESH_SECRET;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'panel-test-access';
    process.env.JWT_REFRESH_SECRET = 'panel-test-refresh';
  });

  afterAll(() => {
    process.env.JWT_ACCESS_SECRET = originalAccessSecret;
    process.env.JWT_REFRESH_SECRET = originalRefreshSecret;
  });

  function makeRefreshService(dbRole: string, tokenRole = 'doctor') {
    const tokenHash = createHash('sha256')
      .update('refresh-1', 'utf8')
      .digest('hex');
    const session = {
      session_id: 'session-1',
      user_id: 'u-1',
      refresh_token_hash: tokenHash,
      ip_address: '127.0.0.1',
      device_info: 'panel-test',
    };
    const users = {
      findOne: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        role: dbRole,
        status: 'active',
        password_changed_at: null,
        onboarding_completed: true,
        preferred_language: 'fa',
        must_change_password: false,
      }),
    };
    const sessions = {
      findOne: jest.fn().mockResolvedValue(session),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const jwt = {
      verify: jest.fn().mockReturnValue({
        sub: 'u-1',
        role: tokenRole,
        iat: Math.floor(Date.now() / 1000),
      }),
      sign: jest.fn((_payload: unknown, options: { secret: string }) =>
        options.secret === 'panel-test-refresh' ? 'new-refresh' : 'new-access',
      ),
    };
    const service = new AuthService(
      users as unknown as never,
      sessions as unknown as never,
      {} as unknown as never,
      jwt as unknown as JwtService,
    );
    return { service, sessions, jwt };
  }

  it('uses the current DB role and leaves the session untouched on denial', async () => {
    const { service, sessions, jwt } = makeRefreshService('patient', 'doctor');

    let refusal: ForbiddenException | undefined;
    try {
      await service.refreshToken('refresh-1', '127.0.0.1', 'panel-test', {
        panelOnly: true,
      });
    } catch (error) {
      refusal = error as ForbiddenException;
    }

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect(refusal?.getResponse()).toEqual({
      message: 'This account is not allowed to access the operations panel',
      error_code: PANEL_ACCESS_DENIED_CODE,
    });
    expect(sessions.delete).not.toHaveBeenCalled();
    expect(sessions.save).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('allows a currently staff DB role even when the old JWT role was mobile-only', async () => {
    const { service, sessions } = makeRefreshService('doctor', 'patient');

    await expect(
      service.refreshToken('refresh-1', '127.0.0.1', 'panel-test', {
        panelOnly: true,
      }),
    ).resolves.toMatchObject({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
    });
    expect(sessions.delete).toHaveBeenCalledWith({ session_id: 'session-1' });
    expect(sessions.save).toHaveBeenCalledTimes(1);
  });

  it('does not impose the Panel role restriction on the existing mobile refresh route', async () => {
    const { service } = makeRefreshService('patient', 'patient');

    await expect(
      service.refreshToken('refresh-1', '127.0.0.1', 'panel-test'),
    ).resolves.toMatchObject({ access_token: 'new-access' });
  });
});
