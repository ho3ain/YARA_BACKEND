/**
 * The one password policy the API enforces.
 *
 * Create-staff, change-password and reset-complete all call this so a bypassed
 * validation pipe cannot store a weaker digest than the DTO would have allowed.
 * The codes are the same strings class-validator puts on the DTO, so the panel
 * maps them in one place.
 */
export function passwordPolicyViolation(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'AUTH.PASSWORD_REQUIRED';
  }
  if (password.length < 8) return 'AUTH.PASSWORD_MIN_LENGTH';
  if (!/[A-Z]/.test(password)) return 'AUTH.PASSWORD_UPPERCASE_REQUIRED';
  if (!/[a-z]/.test(password)) return 'AUTH.PASSWORD_LOWERCASE_REQUIRED';
  if (!/[0-9]/.test(password)) return 'AUTH.PASSWORD_DIGIT_REQUIRED';
  if (!/[\W_]/.test(password)) return 'AUTH.PASSWORD_SPECIAL_REQUIRED';
  return null;
}
