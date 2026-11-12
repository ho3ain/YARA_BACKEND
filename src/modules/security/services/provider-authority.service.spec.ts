import type { EntityManager } from 'typeorm';
import { currentProviderAuthorityWithin } from './provider-authority.service';
describe('canonical current provider SQL boundary', () => {
  it.each([
    { rows: [] },
    { rows: [{ allowed: false }] },
    { rows: [{ allowed: 'true' }] },
    { rows: [{ allowed: true }, { allowed: true }] },
  ])(
    'fails closed on missing, false, malformed or ambiguous result %j',
    async ({ rows }) => {
      const query = jest.fn((sql: string) =>
        Promise.resolve(sql.includes('provider_is_eligible') ? rows : []),
      );
      await expect(
        currentProviderAuthorityWithin(
          { query } as unknown as EntityManager,
          'provider',
          'service',
        ),
      ).resolves.toBe(false);
    },
  );
  it('acquires shared advisory locks and uses the supplied transaction without caching', async () => {
    let checks = 0;
    const query = jest.fn((sql: string) => {
      if (sql.includes('provider_is_eligible')) {
        checks++;
        return Promise.resolve([{ allowed: checks === 1 }]);
      }
      return Promise.resolve([]);
    });
    const m = { query } as unknown as EntityManager;
    await expect(
      currentProviderAuthorityWithin(m, 'provider', 'service'),
    ).resolves.toBe(true);
    await expect(
      currentProviderAuthorityWithin(m, 'provider', 'service'),
    ).resolves.toBe(false);
    expect(query).toHaveBeenCalledTimes(6);
    expect(query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_advisory_xact_lock_shared(user_profiles.provider_authority_lock_key($1))',
      ['provider'],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_xact_lock_shared(user_profiles.provider_service_req_lock_key($1))',
      ['service'],
    );
    expect(query).toHaveBeenLastCalledWith(
      'SELECT user_profiles.provider_is_eligible($1,$2) AS allowed',
      ['provider', 'service'],
    );
  });
});
