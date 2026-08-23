import { ForbiddenException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

function contextWith(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('accepts legacy role casing and compares canonically', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['PATIENT']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(
        contextWith({ sub: 'u1', user_id: 'u1', role: 'patient' }),
      ),
    ).toBe(true);
  });

  it('rejects an invalid authenticated role', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['patient']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(
        contextWith({ sub: 'u1', user_id: 'u1', role: 'invalid' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects a canonical role that is not allowed', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['pharmacist']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(
        contextWith({ sub: 'u1', user_id: 'u1', role: 'patient' }),
      ),
    ).toThrow(ForbiddenException);
  });
});
