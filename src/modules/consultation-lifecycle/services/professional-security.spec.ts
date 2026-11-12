import type { EntityManager } from 'typeorm';
import { DateTime } from 'luxon';
import { UserRole } from '../../auth/enums/user-role.enum';
import { createInMemoryHarness } from '../../service-case/testing/in-memory-data-source';
import { PharmacistEligibilityService } from '../../pharmacist-services/services/eligibility.service';
import { ConsultationLifecycleService } from './lifecycle.service';

const actor = { sub: 'ph1', user_id: 'ph1', role: UserRole.PHARMACIST };

/** These tests exercise real services with an EntityManager double; SQL
 * filtering, PostgreSQL locks, RLS, rollback and real charge are NOT proven. */
function fixture() {
  const harness = createInMemoryHarness();
  harness.add('User', { user_id: 'ph1', status: 'active', role: 'pharmacist' });
  harness.add('Pharmacist', { pharmacist_id: 'canonical-1', user_id: 'ph1' });
  harness.add('PharmacistServiceProfile', {
    provider_profile_id: 'profile-1',
    user_id: 'ph1',
    pharmacist_id: 'canonical-1',
    verification_status: 'verified',
    accepting_cases: true,
    free_form_enabled: true,
    max_active_cases: 5,
  });
  harness.add('PharmacistCredential', {
    provider_profile_id: 'profile-1',
    verification_status: 'verified',
  });
  harness.add('PharmacistAvailability', {
    provider_profile_id: 'profile-1',
    weekday: DateTime.now().setZone('Asia/Tehran').weekday % 7,
    start_minute: 0,
    end_minute: 1440,
  });
  harness.add('ServiceCase', {
    case_id: 'case-1',
    service_type_id: 'service-1',
    status: 'awaiting_assignment',
    topic_id: null,
    intent_id: null,
    priority: 'standard',
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'assignment',
    active: true,
    config: {
      timezone: 'Asia/Tehran',
      offer_ttl_minutes: 30,
      topic_match_weight: 5,
      intent_match_weight: 3,
      load_balance_weight: 2,
      availability_weight: 1,
      priority_weights: { standard: 1 },
    },
  });
  const query = jest.fn((sql: string): Promise<Record<string, unknown>[]> => {
    if (sql.includes('provider_is_eligible'))
      return Promise.resolve([{ allowed: true }]);
    if (sql.includes('FOR UPDATE OF c'))
      return Promise.resolve([
        {
          case_id: 'case-1',
          service_type_id: 'service-1',
          status: 'awaiting_assignment',
          acceptance_due_at: new Date(Date.now() + 60000),
          provider_profile_id: 'profile-1',
          topic_id: null,
          intent_id: null,
        },
      ]);
    if (sql.includes('SELECT 1')) return Promise.resolve([{ eligible: 1 }]);
    if (sql.includes('SELECT order_id'))
      return Promise.resolve([{ order_id: 'order-1' }]);
    return Promise.resolve([]);
  });
  harness.manager.query = query as unknown as EntityManager['query'];
  const rls = {
    withService: jest.fn(
      async (
        _context: string,
        work: (manager: EntityManager) => Promise<unknown>,
      ) => work(harness.manager),
    ),
  };
  const decrypt = jest.fn().mockReturnValue('PRIVATE QUESTION');
  const workflow = { transition: jest.fn().mockResolvedValue({}) };
  const eligibility = new PharmacistEligibilityService();
  const service = new ConsultationLifecycleService(
    rls as never,
    { decrypt } as never,
    workflow as never,
    eligibility,
  );
  // Payment correctness has its own tests. This spy ONLY establishes whether
  // authorization reaches the charging boundary, and with which transaction.
  const consumption = jest
    .spyOn(service, 'consumeOnAcceptanceWithinTransaction')
    .mockResolvedValue({ consumed: true });
  return { service, harness, query, decrypt, workflow, consumption, rls };
}

describe('F-002 lifecycle queue clinical-content containment', () => {
  it.each(['awaiting_assignment', 'accepted'])(
    'never selects, decrypts or exposes a question for %s',
    async (status) => {
      const f = fixture();
      f.query.mockResolvedValue([
        {
          case_id: 'case-1',
          service_type_id: 'service-1',
          status,
          question_encrypted: 'PRIVATE CIPHERTEXT',
        },
      ] as never);
      const result = await f.service.queue(actor);
      expect(result.items).toEqual([
        expect.objectContaining({ question: null, case_id: 'case-1' }),
      ]);
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE/);
      expect(f.decrypt).not.toHaveBeenCalled();
      expect(f.query.mock.calls[0][0]).not.toContain('question_encrypted');
    },
  );
  it('rejects a non-provider before querying cases', async () => {
    const f = fixture();
    await expect(
      f.service.queue({ ...actor, role: UserRole.PATIENT }),
    ).rejects.toThrow('PROVIDER_OR_ADMIN_ONLY');
    expect(f.query).not.toHaveBeenCalled();
  });
});

describe('F-003 lifecycle acceptance reuses live offer eligibility', () => {
  it.each(['pending', 'rejected', 'revoked'])(
    'rejects a %s credential before transition or charge',
    async (status) => {
      const f = fixture();
      f.harness.repository('PharmacistCredential')[0].verification_status =
        status;
      await expect(f.service.acceptCase(actor, 'case-1')).rejects.toThrow(
        'CREDENTIALS_NOT_VERIFIED',
      );
      expect(f.workflow.transition).not.toHaveBeenCalled();
      expect(f.consumption).not.toHaveBeenCalled();
    },
  );
  it('rejects a profile pointing at no canonical identity', async () => {
    const f = fixture();
    f.harness.repository('Pharmacist')[0].user_id = 'other-user';
    await expect(f.service.acceptCase(actor, 'case-1')).rejects.toThrow(
      'PHARMACIST_IDENTITY_NOT_FOUND',
    );
    expect(f.consumption).not.toHaveBeenCalled();
  });
  it('rejects a suspended live account despite SQL/profile approval', async () => {
    const f = fixture();
    f.harness.repository('User')[0].status = 'suspended';
    await expect(f.service.acceptCase(actor, 'case-1')).rejects.toThrow(
      'ACTIVE_PHARMACIST_ACCOUNT_REQUIRED',
    );
    expect(f.workflow.transition).not.toHaveBeenCalled();
    expect(f.consumption).not.toHaveBeenCalled();
  });
  it('allows the legacy verified-credential predicate and passes the same manager to transition and consumption', async () => {
    const f = fixture();
    await expect(f.service.acceptCase(actor, 'case-1')).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(f.workflow.transition).toHaveBeenCalledWith(
      expect.objectContaining({ manager: f.harness.manager, caseId: 'case-1' }),
    );
    expect(f.consumption).toHaveBeenCalledWith(f.harness.manager, 'case-1');
    expect(f.consumption).toHaveBeenCalledTimes(1);
    expect(f.rls.withService).toHaveBeenCalledTimes(1);
  });
});
