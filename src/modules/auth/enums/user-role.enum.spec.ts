import { normalizeUserRole, UserRole } from './user-role.enum';

describe('normalizeUserRole', () => {
  it.each([
    ['patient', UserRole.PATIENT],
    ['PATIENT', UserRole.PATIENT],
    [' caregiver ', UserRole.CAREGIVER],
    ['PHARMACIST', UserRole.PHARMACIST],
    ['admin', UserRole.ADMIN],
  ])('normalizes %s to the canonical role', (input, expected) => {
    expect(normalizeUserRole(input)).toBe(expected);
  });

  it.each([undefined, null, '', 'unknown', 123])(
    'rejects invalid role %p',
    (input) => {
      expect(normalizeUserRole(input)).toBeNull();
    },
  );
});
