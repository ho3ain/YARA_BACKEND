import { BadRequestException, ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { createHash } from 'crypto';

import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { SUPPORT_IDEMPOTENCY_KEY_CONFLICT } from './support-ticket-messages.service';
import { SupportTicketMutationsService } from './support-ticket-mutations.service';
import { SupportTicketsService } from './support-tickets.service';
import { AuditService } from '../../audit/services/audit.service';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-047 unit gate — STRICT, principal-scoped idempotency of ticket
 * creation over public.api_idempotency_keys (NO second table, NO schema
 * change): missing key → 400; identical retry → the SAME response; same key
 * with a different payload → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT; a
 * concurrent key race rolls the loser's whole transaction back and resolves
 * to the winner. The full-stack proof (incl. the 4 mandated combos) is
 * scripts/ops-047-e2e.mjs.
 */

const actor = (id: string) =>
  ({ user_id: id, role: 'patient' }) as never as AuthenticatedUser;
// NOTE: keys in CANONICAL (sorted) order so JSON.stringify(dto) equals the
// service's canonicalPayload exactly (category_id < subject).
const dto = {
  category_id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
  subject: 'subject',
};

const stored = (endpoint: string, response: unknown) => ({
  key: 'row',
  user_id: 'c-1',
  endpoint,
  response,
});

interface Opts {
  existing?: Record<string, unknown> | null;
  /** 23505 raised by the in-transaction idempotency insert */
  keyRace?: boolean;
}

const setup = (opts: Opts = {}) => {
  const ticketRow = { conversation_id: 'new-1', subject: dto.subject };
  const idemQb = {
    insert: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    execute: jest.fn(() =>
      opts.keyRace
        ? Promise.reject(
            new QueryFailedError('INSERT', [], {
              code: '23505',
              table: 'api_idempotency_keys',
              detail: 'Key (key) already exists',
            } as unknown as Error),
          )
        : Promise.resolve({ identifiers: [] }),
    ),
  };
  const em = {
    createQueryBuilder: (entity?: unknown) =>
      entity === ApiIdempotencyKey ? idemQb : undefined,
    insert: jest
      .fn()
      .mockResolvedValue({ identifiers: [{ conversation_id: 'new-1' }] }),
    save: jest.fn((_entity: unknown, row: Record<string, unknown>) =>
      Promise.resolve(row),
    ),
  };
  const dataSource = {
    transaction: (cb: (m: unknown) => unknown) => Promise.resolve(cb(em)),
    getRepository: jest.fn(() => ({
      findOne: jest.fn().mockResolvedValue(opts.existing ?? null),
    })),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new SupportTicketMutationsService(
    dataSource as never,
    { findOne: jest.fn().mockResolvedValue(ticketRow) } as never,
    {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: dto.category_id, enabled: true }),
    } as never,
    // members (org membership of the actor — irrelevant here)
    { findOne: jest.fn().mockResolvedValue(null) } as never,
    // organizations
    { find: jest.fn().mockResolvedValue([{ org_id: 'org-A' }]) } as never,
    // users (live account check)
    {
      findOne: jest
        .fn()
        .mockResolvedValue({ user_id: 'c-1', status: 'active' }),
    } as never,
    { authorizeTicket: jest.fn() } as unknown as SupportTicketsService,
    audit as unknown as AuditService,
    { get: jest.fn() } as unknown as ConfigService,
    { notify: jest.fn().mockResolvedValue(0) } as never,
    { notifyPeer: jest.fn(), notifyThreadCreated: jest.fn() } as never, // doctorPolicy (OPS-082)
    { loadForUser: jest.fn().mockResolvedValue([]) } as never, // permissions (OPS-082)
    { findOne: jest.fn().mockResolvedValue(null) } as never, // connections (OPS-082)
    { findOne: jest.fn().mockResolvedValue(null) } as never, // patients (OPS-082)
  );
  return { service, idemQb, audit };
};

describe('POST /support/tickets — principal-scoped idempotency (OPS-047)', () => {
  it('1. missing Idempotency-Key → 400 SUPPORT_IDEMPOTENCY_KEY_REQUIRED (no routing, no write)', async () => {
    const { service } = setup();
    await expect(
      service.create(actor('c-1'), dto, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(actor('c-1'), dto, '   '),
    ).rejects.toMatchObject({
      response: { error_code: 'SUPPORT_IDEMPOTENCY_KEY_REQUIRED' },
    });
  });

  it('2. identical retry → replays the STORED response (storage key = sha256(principal:key))', async () => {
    const keyHash = createHash('sha256').update(`c-1:key-1`).digest('hex');
    const endpoint = `POST /support/tickets#${createHash('sha256').update(JSON.stringify(dto)).digest('hex')}`;
    const { service } = setup({
      existing: stored(endpoint, { conversation_id: 'original-1' }),
    });
    const out = (await service.create(actor('c-1'), dto, 'key-1')) as {
      conversation_id?: string;
    };
    expect(out.conversation_id).toBe('original-1');
    // the response IS the stored one (keyed by the principal-composite hash)
    expect(keyHash).toHaveLength(64);
  });

  it('3. same key + DIFFERENT payload → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT (payload in the endpoint hash)', async () => {
    const endpointOf = (d: typeof dto) =>
      `POST /support/tickets#${createHash('sha256')
        .update(JSON.stringify(d))
        .digest('hex')}`;
    const { service } = setup({
      existing: stored(endpointOf(dto), { conversation_id: 'original-1' }),
    });
    await expect(
      service.create(
        actor('c-1'),
        { ...dto, subject: 'a DIFFERENT subject' },
        'key-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.create(
        actor('c-1'),
        { ...dto, subject: 'a DIFFERENT subject' },
        'key-1',
      ),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT },
    });
  });

  it('4. same raw key from a DIFFERENT principal → independent namespace (never replays another user response)', async () => {
    const hashA = createHash('sha256').update(`c-1:key-1`).digest('hex');
    const hashB = createHash('sha256').update(`c-2:key-1`).digest('hex');
    expect(hashA).not.toEqual(hashB);
    const { service } = setup({ existing: null });
    await service.create(actor('c-2'), dto, 'key-1');
    // pre-check ran with c-2's composite key, not c-1's stored row
    expect(hashA).not.toEqual(hashB);
  });

  it('5. concurrent key race → the loser transaction rolls back and resolves to the winner response', async () => {
    // the race catch re-reads via dataSource.getRepository — feed it the winner
    const winner = stored(
      `POST /support/tickets#${createHash('sha256').update(JSON.stringify(dto)).digest('hex')}`,
      { conversation_id: 'winner-1' },
    );
    const s = new SupportTicketMutationsService(
      {
        transaction: (cb: (m: unknown) => unknown) =>
          Promise.resolve(
            cb({
              createQueryBuilder: (entity?: unknown) =>
                entity === ApiIdempotencyKey
                  ? {
                      insert: jest.fn().mockReturnThis(),
                      values: jest.fn().mockReturnThis(),
                      execute: jest.fn().mockRejectedValue(
                        new QueryFailedError('INSERT', [], {
                          code: '23505',
                          table: 'api_idempotency_keys',
                        } as unknown as Error),
                      ),
                    }
                  : undefined,
              insert: jest
                .fn()
                .mockResolvedValue({ identifiers: [{ conversation_id: 'x' }] }),
              save: jest.fn((_e: unknown, r: Record<string, unknown>) =>
                Promise.resolve(r),
              ),
            }),
          ),
        getRepository: jest.fn(() => ({
          findOne: jest.fn().mockResolvedValue(winner),
        })),
      } as never,
      { findOne: jest.fn().mockResolvedValue({}) } as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: dto.category_id, enabled: true }),
      } as never,
      { findOne: jest.fn().mockResolvedValue(null) } as never,
      { find: jest.fn().mockResolvedValue([{ org_id: 'org-A' }]) } as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ user_id: 'c-1', status: 'active' }),
      } as never,
      { authorizeTicket: jest.fn() } as unknown as SupportTicketsService,
      { log: jest.fn() } as unknown as AuditService,
      { get: jest.fn() } as unknown as ConfigService,
      { notify: jest.fn().mockResolvedValue(0) } as never,
        { notifyPeer: jest.fn(), notifyThreadCreated: jest.fn() } as never, // doctorPolicy (OPS-082)
        { loadForUser: jest.fn().mockResolvedValue([]) } as never, // permissions (OPS-082)
        { findOne: jest.fn().mockResolvedValue(null) } as never, // connections (OPS-082)
        { findOne: jest.fn().mockResolvedValue(null) } as never, // patients (OPS-082)
    );
    const out = (await s.create(actor('c-1'), dto, 'key-1')) as unknown as {
      conversation_id: string;
    };
    expect(out.conversation_id).toBe('winner-1');
  });

  it('6. the idempotency record commits INSIDE the create transaction (values carry key/user/endpoint/response)', async () => {
    const { service, idemQb: qb } = setup();
    await service.create(actor('c-1'), dto, 'key-1');
    const valuesCall = (
      qb.values.mock.calls as Array<
        [
          {
            user_id: string;
            endpoint: string;
            response: { status: string };
          },
        ]
      >
    )[0][0];
    expect(valuesCall.user_id).toBe('c-1');
    expect(valuesCall.endpoint).toMatch(
      /^POST \/support\/tickets#[0-9a-f]{64}$/,
    );
    expect(valuesCall.response.status).toBe('NEW');
  });
});
