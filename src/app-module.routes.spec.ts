import fs from 'fs';
import path from 'path';

/**
 * BOOT-ROUTE-001: NestJS 11 / path-to-regexp v8 refuses the legacy `(.*)`
 * wildcard. It logs eight `LegacyRouteConverter` WARN lines at boot and then
 * silently auto-converts them — a deprecation that will become a hard error.
 * The middleware routes must use the named-wildcard form `{*path}`.
 */
describe('BOOT-ROUTE-001 — middleware wildcard routes', () => {
  const source = fs.readFileSync(path.join(__dirname, 'app.module.ts'), 'utf8');

  const prefixes = [
    'prescriptions',
    'pharmacy',
    'symptoms',
    'routines',
    'notifications',
    'medication',
    'measurement',
    'content',
  ];

  it('contains no legacy `(.*)` route wildcard', () => {
    expect(source).not.toMatch(/path:\s*'[^']*\(\.\*\)'/);
  });

  it.each(prefixes)('registers %s with the v8 named wildcard', (prefix) => {
    expect(source).toContain(
      `{ path: '${prefix}/{*path}', method: RequestMethod.ALL }`,
    );
  });

  it('keeps the support-tickets exclusion on the new wildcard syntax', () => {
    expect(source).toContain("path: 'support/tickets/{*path}'");
    expect(source).toContain("path: 'support/{*path}'");
  });
});
