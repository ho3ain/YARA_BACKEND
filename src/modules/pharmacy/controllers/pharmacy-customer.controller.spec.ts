import 'reflect-metadata';

import { PharmacyCustomerController } from './pharmacy-customer.controller';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../../auth/decorators/permissions.decorator';

/**
 * OPS-061 — the route-level authorization WIRING must be verifiable without
 * booting the app (UI-hide ≠ authorization; a direct fetch must hit real
 * guards). This pins: JWT → ProfessionalAuthorityGuard → roles(pharmacist)
 * → permission (pharmacy.customer.pii.read) on the controller, and the route path.
 */
describe('PharmacyCustomerController — authorization wiring (OPS-061)', () => {
  it('is declared under pharmacy/customers with JWT + roles + permission guards', () => {
    const path = Reflect.getMetadata(
      'path',
      PharmacyCustomerController,
    ) as string;
    expect(path).toBe('pharmacy/customers');

    const guards = Reflect.getMetadata(
      '__guards__',
      PharmacyCustomerController,
    ) as Array<new (...args: never[]) => unknown>;
    expect(guards).toEqual([
      JwtAuthGuard,
      ProfessionalAuthorityGuard,
      RolesGuard,
      PermissionGuard,
    ]);
  });

  it('requires the pharmacist role and the pharmacy.customer.pii.read permission', () => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      PharmacyCustomerController,
    ) as string[];
    expect(roles).toEqual(['pharmacist']);

    const permissions = Reflect.getMetadata(
      PERMISSIONS_KEY,
      PharmacyCustomerController,
    ) as string[];
    expect(permissions).toEqual(['pharmacy.customer.pii.read']);
  });
});
