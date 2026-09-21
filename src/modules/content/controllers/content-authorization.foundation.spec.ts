import { UserRole } from '../../auth/enums/user-role.enum';
import { ContentAdminController } from './content-admin.controller';
import { ContentController } from './content.controller';

/**
 * The authorization surface, asserted rather than promised.
 *
 * These checks exist because the content module is the one place in the system
 * where an admin legitimately asks "how many readers match this rule". The
 * answers are counts, and they must not be reachable by a patient: a route that
 * quietly loses its `@Roles(UserRole.ADMIN)` while gaining a feature is exactly
 * the regression this file is for.
 */
const ROLES_KEY = 'roles';
const GUARDS_KEY = '__guards__';

function handlersOf(controller: { prototype: object }): string[] {
  return Object.getOwnPropertyNames(controller.prototype).filter(
    (name) => name !== 'constructor',
  );
}

describe('content controller authorization', () => {
  it('guards both controllers with the JWT and roles guards at class level', () => {
    for (const controller of [ContentController, ContentAdminController]) {
      const guards = Reflect.getMetadata(GUARDS_KEY, controller) as unknown[];
      expect(guards.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('restricts every admin handler to the admin/super-admin roles', () => {
    // SUPER-ADMIN FOUNDATION: the allowed set widened EXACTLY by the new
    // super_admin role — still an explicit @Roles configuration enforced by
    // the same RolesGuard (no guard removed, no wildcard, no bypass).
    const classRoles = Reflect.getMetadata(
      ROLES_KEY,
      ContentAdminController,
    ) as UserRole[];
    expect(classRoles).toEqual([UserRole.ADMIN, UserRole.SUPER_ADMIN]);

    for (const name of handlersOf(ContentAdminController)) {
      // Method-level metadata lives on the handler function, which is what the
      // decorator defines it on; reading it off the prototype returns nothing and
      // would make this loop pass without checking anything.
      const own = Reflect.getMetadata(
        ROLES_KEY,
        (
          ContentAdminController.prototype as unknown as Record<string, unknown>
        )[name] as object,
      ) as UserRole[] | undefined;
      const effective = own ?? classRoles;
      expect({ handler: name, roles: effective }).toEqual({
        handler: name,
        roles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
      });
    }
  });

  it('keeps reader routes reachable by patients and caregivers, not pharmacists', () => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      ContentController,
    ) as UserRole[];
    expect(roles).toEqual(
      expect.arrayContaining([
        UserRole.PATIENT,
        UserRole.CAREGIVER,
        UserRole.ADMIN,
      ]),
    );
    expect(roles).not.toContain(UserRole.PHARMACIST);
    expect(roles).not.toContain(UserRole.SUPPORT);
  });

  it('exposes the audience estimate only through the admin controller', () => {
    const readerHandlers = handlersOf(ContentController);
    expect(readerHandlers).not.toEqual(
      expect.arrayContaining([
        'estimate',
        'estimateForArticle',
        'upsertRule',
        'attachProduct',
      ]),
    );
    expect(handlersOf(ContentAdminController)).toEqual(
      expect.arrayContaining([
        'estimate',
        'upsertRule',
        'attachProduct',
        'runPublications',
      ]),
    );
  });
});
