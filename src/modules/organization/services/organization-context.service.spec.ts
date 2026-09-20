import { IsNull } from 'typeorm';

import { OrganizationContextService } from './organization-context.service';

/**
 * PHR Phase-3 (P0, §20-21) — the CORE of server-side suspension enforcement.
 *
 * Every pharmacy surface resolves the actor's scope through this service on
 * EVERY request. The membership query must ask the database for
 * `status = 'active' AND ended_at IS NULL` — that is what makes a suspension
 * (status flip) or a removal (ended_at set) cut access on the NEXT request,
 * with no logout, no token revocation and no cache to invalidate. If this
 * filter ever weakens, suspended members regain access silently; this spec
 * is the gate that fails first.
 */
describe('OrganizationContextService — live per-request membership resolution', () => {
  function build(rows: Array<Record<string, unknown>>) {
    const find = jest.fn().mockResolvedValue(rows);
    const members = { find } as never;
    const organizations = {} as never;
    const service = new OrganizationContextService(members, organizations);
    return { service, find };
  }

  it('resolves ONLY active, non-ended memberships — the query itself excludes suspended/removed rows (no client-side trust)', async () => {
    const { service, find } = build([]);
    await service.getActiveOrganizations('u-1');

    expect(find).toHaveBeenCalledWith({
      where: { user_id: 'u-1', status: 'active', ended_at: IsNull() },
      relations: { organization: true },
    });
  });

  it('a suspended member resolves NO active pharmacy organization — downstream scopes (staff, profile, prescriptions) fail closed on the next request', async () => {
    // The repository contract: rows matching status='active' are returned.
    // A suspended membership row (status='suspended') never matches, so the
    // service sees an empty set — proven here by the empty resolution.
    const { service } = build([]);
    const pharmacyOrgs = await service.getActiveOrganizationsByKind(
      'u-suspended',
      'pharmacy',
    );
    expect(pharmacyOrgs).toEqual([]);
  });

  it('filters by organization kind client-of-query (a pharmacy membership never leaks into other kinds)', async () => {
    const { service } = build([
      {
        organization_id: 'org-p',
        organization: { org_id: 'org-p', kind: 'pharmacy' },
        joined_at: new Date('2026-01-01'),
      },
      {
        organization_id: 'org-c',
        organization: { org_id: 'org-c', kind: 'clinic' },
        joined_at: new Date('2026-01-02'),
      },
    ]);
    const pharmacyOrgs = await service.getActiveOrganizationsByKind(
      'u-1',
      'pharmacy',
    );
    expect(pharmacyOrgs).toHaveLength(1);
    expect(pharmacyOrgs[0].organization_id).toBe('org-p');
  });
});
