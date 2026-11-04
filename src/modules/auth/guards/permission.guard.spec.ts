import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { PERMISSION_DENIED_CODE, PermissionGuard } from './permission.guard';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { UserRole } from '../enums/user-role.enum';

/**
 * OPS-011 — the shared gate. Denied paths are the contract: no identity, no
 * grant, an inactive account — all 401/403 with a stable machine code; the
 * allow path attaches the CURRENT grant set to the request identity.
 */
describe('PermissionGuard (OPS-011)', () => {
  type ReflectorMap = Record<string, unknown>;

  const makeContext = (
    metadata: ReflectorMap,
    user?: Record<string, unknown>,
  ) => {
    const request: { user?: Record<string, unknown> } = {};
    if (user) request.user = user;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => 'handler',
      getClass: () => 'class',
    } as unknown as ExecutionContext;
    const reflector = new Reflector();
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockImplementation((key: string) => {
        const fromClass = metadata[`class:${key}`];
        const fromHandler = metadata[`handler:${key}`];
        return (fromHandler ?? fromClass) as never;
      });
    jest
      .spyOn(reflector, 'get')
      .mockImplementation(
        (key: string) => metadata[`handler:${String(key)}`] as never,
      );
    return { context, request, reflector };
  };

  const makeGuard = (granted: string[] | Error, reflector: Reflector) => {
    const permissions = {
      loadForUser: jest.fn(async () => {
        if (granted instanceof Error) throw granted;
        return granted;
      }),
    };
    return {
      guard: new PermissionGuard(reflector, permissions as never),
      permissions,
    };
  };

  it('passes a route with no permission metadata (gate presence is OPS-016 arch-test territory)', async () => {
    const { context, reflector } = makeContext({}, { user_id: 'u-1' });
    const { guard } = makeGuard([], reflector);

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('refuses an unauthenticated request to a permission-gated route with 401', async () => {
    const { context, reflector } = makeContext({
      [`handler:${PERMISSIONS_KEY}`]: ['users.manage'],
    });
    const { guard } = makeGuard([], reflector);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('denies a missing permission with the stable PERMISSION_DENIED code', async () => {
    const { context, reflector } = makeContext(
      { [`handler:${PERMISSIONS_KEY}`]: ['users.manage'] },
      { user_id: 'u-1', role: UserRole.SUPPORT },
    );
    const { guard } = makeGuard([], reflector);

    const error = await guard
      .canActivate(context)
      .catch((e: ForbiddenException) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      error_code: PERMISSION_DENIED_CODE,
      details: { missing: ['users.manage'] },
    });
  });

  it('allows when the permission is currently granted and attaches the current grants', async () => {
    const { context, request, reflector } = makeContext(
      { [`handler:${PERMISSIONS_KEY}`]: ['users.manage'] },
      { user_id: 'u-1', role: UserRole.ADMIN },
    );
    const { guard } = makeGuard(
      ['users.manage', 'org.member.manage'],
      reflector,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user?.permissions).toEqual([
      'users.manage',
      'org.member.manage',
    ]);
  });

  it('denies an inactive account (resolver returns empty) — suspension is immediate', async () => {
    const { context, reflector } = makeContext(
      { [`handler:${PERMISSIONS_KEY}`]: ['users.manage'] },
      { user_id: 'u-1', role: UserRole.ADMIN },
    );
    const { guard } = makeGuard([], reflector);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('requires ALL listed permissions (fail closed on partial grants)', async () => {
    const { context, reflector } = makeContext(
      { [`handler:${PERMISSIONS_KEY}`]: ['users.manage', 'org.verify'] },
      { user_id: 'u-1', role: UserRole.ADMIN },
    );
    const { guard } = makeGuard(['users.manage'], reflector);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('honours the legacy connectionRoles metadata it absorbed', async () => {
    const { context, reflector } = makeContext(
      { 'handler:connectionRoles': [UserRole.PATIENT, UserRole.CAREGIVER] },
      { user_id: 'u-1', role: UserRole.PATIENT },
    );
    const { guard } = makeGuard([], reflector);

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('denies a role outside the legacy connectionRoles list', async () => {
    const { context, reflector } = makeContext(
      { 'handler:connectionRoles': [UserRole.PATIENT, UserRole.CAREGIVER] },
      { user_id: 'u-1', role: UserRole.DOCTOR },
    );
    const { guard } = makeGuard([], reflector);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
