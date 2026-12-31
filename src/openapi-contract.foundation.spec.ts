import * as fs from 'fs';
import * as path from 'path';

import * as jsYaml from 'js-yaml';

/**
 * OpenAPI contract integrity (OPS-003 / P4-CONTRACT-VALIDATION support).
 *
 * `npm run openapi:check` is the canonical gate (python): it lints the spec and
 * cross-checks every controller route against it. This unit spec guards the
 * same artifact INSIDE the jest suite so a broken spec cannot slip in between
 * gate runs:
 *   1. the checked-in `openapi/openapi-v1.yaml` parses as OpenAPI 3.0.x;
 *   2. every `$ref` (paths, parameters, responses, schemas) resolves locally —
 *      the same resolution the lint rules R-LINT-07/08/09 enforce;
 *   3. the paths this phase documented exist with the methods the controllers
 *      actually register (spot-checks, not a duplicate of the python scanner).
 */
describe('OpenAPI spec integrity (OPS-003)', () => {
  const specPath = path.join(__dirname, '..', 'openapi', 'openapi-v1.yaml');
  const spec = jsYaml.load(fs.readFileSync(specPath, 'utf8')) as {
    openapi: string;
    info: { version: string };
    paths: Record<string, Record<string, unknown>>;
    components: {
      schemas: Record<string, unknown>;
      responses: Record<string, unknown>;
    };
  };

  const resolveLocal = (ref: string): unknown => {
    const [root, ...parts] = ref.split('/');
    expect(root).toBe('#');
    let node: unknown = spec;
    for (const part of parts) {
      node = (node as Record<string, unknown>)?.[part];
    }
    return node;
  };

  it('parses the checked-in spec as OpenAPI 3.0.x with paths', () => {
    expect(spec.openapi.startsWith('3.0')).toBe(true);
    expect(Object.keys(spec.paths).length).toBeGreaterThan(200);
    expect(spec.info.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('resolves every $ref in the document locally', () => {
    const refs: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node && typeof node === 'object') {
        const ref = (node as { $ref?: string }).$ref;
        if (typeof ref === 'string' && ref.startsWith('#/')) refs.push(ref);
        Object.values(node).forEach(walk);
      }
    };
    walk(spec.paths);
    walk(spec.components);
    expect(refs.length).toBeGreaterThan(50);
    for (const ref of refs) {
      expect(resolveLocal(ref)).toBeDefined();
    }
  });

  it('documents the OPS-003 routes with the methods the controllers register', () => {
    // (path, method, path-parameters that must be declared)
    const expectations: Array<[string, string, string[]]> = [
      ['/connection-requests', 'get', []],
      ['/connection-requests', 'post', []],
      ['/connection-requests/{id}', 'get', ['id']],
      ['/connection-requests/{id}/permissions', 'patch', ['id']],
      ['/connections/{id}/customization', 'patch', ['id']],
      ['/connections/{id}/escalate', 'post', ['id']],
      ['/health', 'get', []],
      ['/auth/phone/request-otp', 'post', []],
      ['/auth/phone/verify-otp', 'post', []],
      ['/activities/analytics/stats', 'get', []],
      ['/activities/catalog', 'get', []],
      ['/conditions', 'get', []],
      ['/measurement/analytics/trend', 'get', []],
      ['/medication/my/plans/schedule-preview', 'post', []],
      ['/progress/persons', 'get', []],
      ['/progress/aggregate', 'get', []],
      ['/progress/months', 'get', []],
      ['/progress/view-config', 'put', []],
      ['/progress/view-config/sections/{sectionId}', 'put', ['sectionId']],
      ['/progress/export/pdf', 'post', []],
      ['/progress/share-codes', 'get', []],
      ['/progress/share-codes', 'post', []],
      ['/progress/share-codes/redeem', 'post', []],
      ['/progress/share-codes/{id}/revoke', 'post', ['id']],
      ['/progress/share-view/aggregate', 'get', []],
      ['/progress/share-view/granted', 'get', []],
      ['/reminders/occurrences/{id}', 'patch', ['id']],
      ['/reminders/performance', 'get', []],
      ['/reminders/streak', 'get', []],
      ['/symptoms/analytics/trend', 'get', []],
      ['/user/devices', 'post', []],
    ];
    for (const [p, method, pathParams] of expectations) {
      const op = (spec.paths[p]?.[method] ?? null) as
        | { parameters?: Array<{ name: string; in: string }> }
        | null;
      expect({ path: p, method, present: op !== null }).toEqual({
        path: p,
        method,
        present: true,
      });
      const declared = (op?.parameters ?? [])
        .filter((param) => param.in === 'path')
        .map((param) => param.name);
      expect(declared).toEqual(pathParams);
    }
    // GET /connection-requests is a real, guarded list operation consumed by
    // App's connectionApi.listRequests; keep it aligned with the controller.
    expect(spec.paths['/connection-requests']?.['get']).toBeDefined();
  });
});
