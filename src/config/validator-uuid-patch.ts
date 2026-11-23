import Module from 'module';

const LOOSE_UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Custom loose UUID validator that accepts all valid 128-bit hex UUIDs,
 * including PostgreSQL-generated, RFC 4122 (v1-v8), and seed/test UUIDs.
 */
export function isLooseUUID(str: unknown): boolean {
  if (typeof str !== 'string') return false;
  return LOOSE_UUID_REGEX.test(str);
}

// Patch Node.js module resolution for validator/lib/isUUID
const origRequire = (Module.prototype as any).require;
(Module.prototype as any).require = function (id: string) {
  if (
    id === 'validator/lib/isUUID' ||
    id.endsWith('/validator/lib/isUUID.js') ||
    id.endsWith('/validator/lib/isUUID')
  ) {
    const fn: any = function (str: any) {
      if (typeof str !== 'string') return false;
      return LOOSE_UUID_REGEX.test(str);
    };
    fn.default = fn;
    return fn;
  }
  return origRequire.apply(this, arguments);
};
