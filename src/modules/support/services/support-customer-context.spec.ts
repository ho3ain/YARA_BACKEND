import { ForbiddenException } from '@nestjs/common';

import { SupportCustomerContextService } from './support-customer-context.service';
import { SupportTicketsService } from './support-tickets.service';
import { AuditService } from '../../audit/services/audit.service';
import { SupportAccessPolicyService } from './support-access-policy.service';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';

/**
 * OPS-045 unit gate — the projection is EXHAUSTIVE and minimum-necessary:
 * care_summary exists ONLY with read_care, its keys are exactly the locked
 * four, and the audit row carries levels + field KEYS (never data). The
 * full-stack privacy proof is scripts/ops-045-e2e.mjs.
 */

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    status: 'OPEN',
    escalated: false,
    ...over,
  }) as ChatConversation;

interface Opts {
  careAllowed?: boolean;
  patient?: { patient_id: string } | null;
  account?: { email: string; role: string; status: string } | null;
  activeMeds?: Array<{
    patient_medication_id: string;
    custom_name: string | null;
    medication_id: string | null;
  }>;
  plans?: number;
  adherenceRows?: Array<{ status: string; n: string }>;
  ticketStatus?: ChatConversation['status'];
}

const setup = (opts: Opts = {}) => {
  const authorize = jest.fn().mockResolvedValue({
    ticket: ticket({ status: opts.ticketStatus ?? 'OPEN' }),
    decision: { allowed: true, customerScope: false, staff: true },
  });
  const decide = jest.fn().mockResolvedValue({
    allowed: opts.careAllowed ?? false,
    customerScope: false,
    staff: true,
  });
  const users = {
    findOne: jest.fn().mockResolvedValue(
      opts.account === undefined
        ? {
            user_id: 'customer-1',
            email: 'cust@example.com',
            role: 'patient',
            status: 'active',
            created_at: new Date('2026-01-01'),
          }
        : (opts.account ?? null),
    ),
  };
  const patients = {
    findOne: jest.fn().mockResolvedValue(
      opts.patient === undefined
        ? {
            patient_id: 'pat-1',
            user_id: 'customer-1',
            created_at: new Date(),
          }
        : (opts.patient ?? null),
    ),
  };
  const patientMedications = {
    find: jest.fn().mockResolvedValue(
      opts.activeMeds === undefined
        ? [
            {
              patient_medication_id: 'pm-1',
              custom_name: 'لوزارتان',
              medication_id: 'm-1',
            },
            {
              patient_medication_id: 'pm-2',
              custom_name: null,
              medication_id: 'abcd1234-0000-0000-0000-000000000000',
            },
          ]
        : (opts.activeMeds ?? []),
    ),
  };
  const medicationPlans = {
    find: jest
      .fn()
      .mockResolvedValue(
        Array.from({ length: opts.plans ?? 1 }, () => ({ plan_id: 'p' })),
      ),
  };
  const adherence = {
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of [
        'select',
        'addSelect',
        'where',
        'andWhere',
        'andWhere',
        'groupBy',
      ])
        qb[m] = jest.fn().mockReturnThis();
      qb.getRawMany = jest.fn().mockResolvedValue(
        opts.adherenceRows ?? [
          { status: 'taken', n: '8' },
          { status: 'late', n: '1' },
          { status: 'missed', n: '1' },
        ],
      );
      return qb;
    },
  };
  const ticketEvents = {
    find: jest.fn().mockResolvedValue([
      {
        ticket_id: 't-1',
        action: 'ticket.status_changed',
        created_at: new Date(),
      },
    ]),
  };
  const tickets = {
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['select', 'where', 'orderBy'])
        qb[m] = jest.fn().mockReturnThis();
      qb.limit = jest.fn().mockReturnThis();
      qb.getRawMany = jest
        .fn()
        .mockResolvedValue([{ id: 't-1' }, { id: 't-0' }]);
      return qb;
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new SupportCustomerContextService(
    users as never,
    tickets as never,
    patients as never,
    patientMedications as never,
    medicationPlans as never,
    adherence as never,
    ticketEvents as never,
    { authorizeTicket: authorize } as unknown as SupportTicketsService,
    { decide } as unknown as SupportAccessPolicyService,
    audit as unknown as AuditService,
  );
  const actor = { user_id: 'agent-1', role: 'support' } as never;
  return {
    service,
    audit,
    authorize,
    actor,
    medicationPlans,
    patientMedications,
    adherence,
  };
};

describe('SupportCustomerContextService (OPS-045)', () => {
  it('rejects any access_reason other than the exact "ticket_id"', async () => {
    const { service, actor } = setup();
    await expect(
      service.getCustomerContext(actor, 't-1', 'curiosity'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getCustomerContext(actor, 't-1', 'ticket_id '),
    ).rejects.toThrow(/exactly/);
  });

  it('closed ticket → 403 (never an empty success)', async () => {
    const { service, actor } = setup({ ticketStatus: 'CLOSED' });
    await expect(
      service.getCustomerContext(actor, 't-1', 'ticket_id'),
    ).rejects.toThrow(/closed/i);
  });

  it('WITHOUT read_care: care_summary absent, product_state has counts/flags only', async () => {
    const { service, actor } = setup({ careAllowed: false });
    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');
    expect(ctx.levels).toEqual(['account', 'product_state']);
    expect(ctx.care_summary).toBeUndefined();
    expect(ctx.product_state).toEqual({
      active_medication_count: 2,
      active_plan_flag: true,
    });
    expect(Object.keys(ctx.product_state)).not.toContain(
      'active_medication_names',
    );
  });

  it('WITH read_care: exactly the locked minimum keys, bounded names, aggregate band', async () => {
    const { service, actor } = setup({ careAllowed: true });
    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');
    expect(ctx.levels).toContain('care_summary');
    expect(Object.keys(ctx.care_summary ?? {}).sort()).toEqual(
      [
        'active_medication_names',
        'active_plan_flag',
        'adherence_band',
        'recent_technical_events',
      ].sort(),
    );
    expect(ctx.care_summary?.active_medication_names).toEqual([
      'لوزارتان',
      'داروی #abcd1234',
    ]);
    // 8 taken + 1 late + 1 missed → 9/10 positive → 'good'
    expect(ctx.care_summary?.adherence_band).toBe('good');
  });

  it('no completed adherence occurrences → honest null band (never fabricated)', async () => {
    const { service, actor } = setup({ careAllowed: true, adherenceRows: [] });
    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');
    expect(ctx.care_summary?.adherence_band).toBeNull();
  });

  /**
   * REGRESSION — release verification FIX-11 (was an HTTP 500 in production
   * code paths). A customer WITH a patient profile but WITHOUT any active
   * medication made the adherence aggregate expand `IN (:...ids)` from an
   * empty array to a literal `IN ()`, which PostgreSQL rejects:
   *   QueryFailedError: syntax error at or near ")"
   * so GET /support/tickets/:ticket_id/customer-context returned 500
   * INTERNAL_ERROR for every such customer. The aggregate must not be issued
   * at all, and the band must stay the honest unknown (null).
   */
  it('patient with NO active medications → no adherence query, honest null band (was HTTP 500)', async () => {
    const { service, actor, adherence } = setup({
      careAllowed: true,
      activeMeds: [],
    });
    const spy = jest.spyOn(adherence, 'createQueryBuilder');

    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');

    expect(spy).not.toHaveBeenCalled();
    expect(ctx.care_summary?.adherence_band).toBeNull();
    expect(ctx.care_summary?.active_medication_names).toEqual([]);
    expect(ctx.product_state).toEqual({
      active_medication_count: 0,
      active_plan_flag: false,
    });
  });

  it('the adherence aggregate NEVER receives an empty id list (no `IN ()` SQL)', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const { service, actor, adherence } = setup({ careAllowed: true });
    const original = adherence.createQueryBuilder.bind(adherence);
    adherence.createQueryBuilder = () => {
      const qb = original();
      const innerWhere = qb.where;
      qb.where = (sql: string, params?: Record<string, unknown>) => {
        if (params) captured.push(params);
        return innerWhere.call(qb, sql, params);
      };
      return qb;
    };

    await service.getCustomerContext(actor, 't-1', 'ticket_id');

    expect(captured.length).toBeGreaterThan(0);
    for (const params of captured) {
      for (const value of Object.values(params)) {
        if (Array.isArray(value)) expect(value.length).toBeGreaterThan(0);
      }
    }
  });

  it('customer without a patient profile → truthful empty context', async () => {
    const { service, actor } = setup({ careAllowed: true, patient: null });
    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');
    expect(ctx.account.has_patient_profile).toBe(false);
    expect(ctx.product_state).toEqual({
      active_medication_count: 0,
      active_plan_flag: false,
    });
    expect(ctx.care_summary?.active_medication_names).toEqual([]);
  });

  it('audit row carries levels + field KEYS only — never medication data', async () => {
    const { service, actor, audit } = setup({ careAllowed: true });
    await service.getCustomerContext(actor, 't-1', 'ticket_id');
    const payload = (
      audit.log.mock.calls as Array<
        [
          {
            action: string;
            payload: { levels: string[]; fields: Record<string, string[]> };
          },
        ]
      >
    )[0][0];
    expect(payload.action).toBe('support.context.view');
    expect(payload.payload.levels).toContain('care_summary');
    expect(payload.payload.fields.account).toContain('masked_email');
    expect(JSON.stringify(payload)).not.toContain('لوزارتان');
    expect(JSON.stringify(payload)).not.toMatch(/taken|missed|late/);
  });

  it('account email is MASKED in the response', async () => {
    const { service, actor } = setup();
    const ctx = await service.getCustomerContext(actor, 't-1', 'ticket_id');
    expect(ctx.account.masked_email).toBe('c***@example.com');
    expect(JSON.stringify(ctx)).not.toContain('cust@example.com');
  });
});
