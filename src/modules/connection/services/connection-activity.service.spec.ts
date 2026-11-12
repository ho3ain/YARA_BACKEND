import { ForbiddenException } from '@nestjs/common';

import { ConnectionService } from './connection.service';

/**
 * Spec §10.1 — GET /connections/:id/activity service behaviour:
 * party-only visibility, request-phase events included via the ACCEPTED
 * audit row, and metadata whitelisting (no sensitive keys leak).
 */
describe('ConnectionService.getActivity (spec §10.1)', () => {
  const connection = {
    id: 'conn-1',
    target_person_id: 'patient-1',
    acceptor_account_id: 'caregiver-account',
    connection_type: 'caregiver',
  };

  function build(rows: unknown[], acceptedRow: unknown) {
    const auditRepo = {
      findOne: jest.fn(() => Promise.resolve(acceptedRow)),
      findAndCount: jest.fn(() => Promise.resolve([rows, rows.length])),
    };
    const service = new ConnectionService(
      { findOne: jest.fn(() => Promise.resolve(connection)) } as never,
      {} as never,
      {} as never,
      {
        getRepository: jest.fn(() => auditRepo),
        query: jest.fn(() => Promise.resolve([])),
      } as never,
      {} as never,
      { notify: jest.fn(() => Promise.resolve()) } as never,
      { within: jest.fn().mockResolvedValue(true) } as never,
    );
    return { service, auditRepo };
  }

  it('returns whitelisted activity for a party and includes request-phase events', async () => {
    const rows = [
      {
        event: 'CONNECTION_ACCEPTED',
        actor_account_id: 'caregiver-account',
        timestamp: new Date(),
        connection_id: 'conn-1',
        connection_request_id: 'req-1',
        metadata: {
          connection_type: 'caregiver',
          permissions_count: 3,
          code_hash: 'must-never-leak',
        },
      },
    ];
    const { service, auditRepo } = build(rows, {
      connection_request_id: 'req-1',
    });

    const result = await service.getActivity(
      'conn-1',
      { accountId: 'patient-account', personId: 'patient-1' },
      {},
    );

    expect(result.total).toBe(1);
    expect(result.items[0].metadata).toEqual({
      connection_type: 'caregiver',
      permissions_count: 3,
    });
    expect(auditRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { connection_id: 'conn-1' },
          { connection_request_id: 'req-1' },
        ],
      }),
    );
  });

  it('denies a non-party actor (403 from the shared party check)', async () => {
    const { service } = build([], null);
    await expect(
      service.getActivity(
        'conn-1',
        { accountId: 'stranger', personId: 'someone-else' },
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
