import 'reflect-metadata';

import { PharmacyStaffController } from './pharmacy-staff.controller';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../../auth/decorators/permissions.decorator';

/**
 * OPS-062 — route wiring: staff MANAGEMENT routes are role+permission gated;
 * the ACCEPT route is intentionally NOT permission-gated (the acceptor is
 * not yet a member — membership is the OUTCOME); the org is never a client
 * input on any route (no org param exists).
 */
describe('PharmacyStaffController — authorization wiring (OPS-062)', () => {
  it('is declared under pharmacy/staff with JWT + roles + permission guards and the pharmacist role', () => {
    const path = Reflect.getMetadata('path', PharmacyStaffController) as string;
    expect(path).toBe('pharmacy/staff');

    const guards = Reflect.getMetadata(
      '__guards__',
      PharmacyStaffController,
    ) as Array<new (...args: never[]) => unknown>;
    expect(guards).toEqual([
      JwtAuthGuard,
      ProfessionalAuthorityGuard,
      RolesGuard,
      PermissionGuard,
    ]);

    const roles = Reflect.getMetadata(
      ROLES_KEY,
      PharmacyStaffController,
    ) as string[];
    expect(roles).toEqual(['pharmacist']);
  });

  it('management routes require pharmacy.staff.manage; the accept route does NOT (membership is its outcome)', () => {
    const permsOf = (handler: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(
        PharmacyStaffController.prototype,
        handler,
      );
      return Reflect.getMetadata(
        PERMISSIONS_KEY,
        descriptor?.value as object,
      ) as string[] | undefined;
    };

    // every MANAGEMENT handler carries the permission explicitly
    expect(permsOf('roster')).toEqual(['pharmacy.staff.manage']);
    expect(permsOf('invite')).toEqual(['pharmacy.staff.manage']);
    expect(permsOf('revoke')).toEqual(['pharmacy.staff.manage']);
    expect(permsOf('setStatus')).toEqual(['pharmacy.staff.manage']);
    expect(permsOf('remove')).toEqual(['pharmacy.staff.manage']);

    // the accept handler OVERRIDES with an empty set — no permission gate
    expect(permsOf('accept')).toEqual([]);
  });
});
