import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-081 — doctor workspace permissions.
 *
 * Data migration in the exact shape of SupportPermissions1792000000001:
 * additive permission codes + the role→permission grant for `doctor`.
 * PermissionGuard resolves grants PER REQUEST from auth.role_permissions,
 * so a suspended/revoked doctor loses these on the next call without any
 * logout — no cached capability exists anywhere.
 *
 * `doctor.patients.view` gates the relationship-scoped patient list and the
 * patient overview. The RELATIONSHIP (connections) stays the object-level
 * authority; this route permission only proves the actor is an enabled
 * doctor on this platform.
 */
export const DOCTOR_WORKSPACE_PERMISSIONS: Array<[string, string]> = [
  [
    'doctor.patients.view',
    "List and view the doctor's OWN connected patients (relationship-scoped)",
  ],
];

export class DoctorWorkspacePermissions1793000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [code, description] of DOCTOR_WORKSPACE_PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO auth.permissions (code, description)
         VALUES ($1, $2)
         ON CONFLICT (code) DO NOTHING`,
        [code, description],
      );
    }
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'doctor', permission_id FROM auth.permissions
       WHERE code IN (${DOCTOR_WORKSPACE_PERMISSIONS.map((_, i) => `$${i + 1}`).join(',')})
       ON CONFLICT (role, permission_id) DO NOTHING`,
      DOCTOR_WORKSPACE_PERMISSIONS.map(([code]) => code),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code LIKE 'doctor.patients.%')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code LIKE 'doctor.patients.%'`,
    );
  }
}
