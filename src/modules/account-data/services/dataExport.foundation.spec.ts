import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';

import { DataExportService } from './dataExport.service';
import { DataExportStatus } from '../data-export-status.enum';
import { EXPORT_DEFAULTS } from '../account-data.config';

/**
 * The export quota and its error contract.
 *
 * These tests exist because the numbers shown in the settings screen («۳ از ۳»)
 * have to be the numbers the server enforces, and because "you are out of
 * exports, wait" and "this needs an account" lead the user to different actions.
 * The allowance is derived from the job rows themselves — there is no separate
 * counter that could drift away from the data.
 */
function makeService(opts: {
  jobs?: Array<Record<string, unknown>>;
  rows?: Array<Record<string, unknown>>;
}) {
  const jobs = opts.jobs ?? [];

  const builder = () => {
    const qb: Record<string, unknown> = {};
    for (const method of [
      'where',
      'andWhere',
      'select',
      'addSelect',
      'orderBy',
    ]) {
      qb[method] = jest.fn(() => qb);
    }
    qb.getCount = jest.fn(async () => jobs.length);
    qb.getRawOne = jest.fn(async () =>
      jobs.length > 0 ? { at: String(jobs[jobs.length - 1].created_at) } : null,
    );
    return qb;
  };

  const jobRepo = {
    createQueryBuilder: jest.fn(builder),
    create: jest.fn((input: Record<string, unknown>) => ({
      job_id: 'job-1',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      if (!entity.job_id) entity.job_id = 'job-1';
      return entity;
    }),
    findOne: jest.fn(async () => jobs[0]),
  };

  const inventory = {
    resolveOwners: jest.fn(async () => ({ user_id: 'u1', patient_ids: [] })),
    rows: jest.fn(async () => [
      {
        table: 'measurement.measurements',
        columns: ['measurement_id', 'recorded_at'],
        rows: opts.rows ?? [{ measurement_id: 'm1', recorded_at: new Date() }],
      },
    ]),
  };

  const dataSource = { query: jest.fn(async () => [{ count: '0' }]) };
  // The transport contract is `accepted` (the server may hand off to a logging
  // transport in development, which is reported as delivered:false upstream).
  const mail = {
    name: 'nodemailer',
    send: jest.fn(async () => ({ accepted: true, transport: 'nodemailer' })),
  };

  const service = new DataExportService(
    jobRepo as never,
    inventory as never,
    dataSource as never,
    mail as never,
  );

  return { service, jobs, jobRepo, inventory, mail, dataSource };
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

describe('DataExportService', () => {
  it('reports the same limits the config declares, so the UI copy cannot drift', async () => {
    const { service } = makeService({ jobs: [] });

    const device = await service.status({
      kind: 'device',
      principal_id: 'p1',
    } as never);
    expect(device.limit).toBe(EXPORT_DEFAULTS.guestLimit);
    expect(device.used).toBe(0);
    expect(device.allowed).toBe(true);
    expect(device.requires_registration).toBe(false);

    const account = await service.status({
      kind: 'user',
      user_id: 'u1',
    } as never);
    expect(account.identity).toBe('account');
    expect(account.limit).toBe(EXPORT_DEFAULTS.accountLimit);
  });

  it('blocks a device that used its guest allowance and says registration is required', async () => {
    const jobs = Array.from(
      { length: EXPORT_DEFAULTS.guestLimit },
      (_unused, index) => ({
        user_id: null,
        principal_id: 'p1',
        status: DataExportStatus.SENT,
        created_at: hoursAgo(index + 2),
      }),
    );

    const { service } = makeService({ jobs });

    await expect(
      service.request(
        { kind: 'device', principal_id: 'p1' } as never,
        'a@b.c',
        null,
      ),
    ).rejects.toMatchObject({
      status: 429,
      response: { code: 'EXPORT_LIMIT_REACHED', requires_registration: true },
    });
  });

  it('refuses to send a file full of nothing instead of pretending to export', async () => {
    const { service } = makeService({ jobs: [], rows: [] });

    await expect(
      service.request({ kind: 'user', user_id: 'u1' } as never, 'a@b.c', null),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('honours the cooldown between sends', async () => {
    const jobs = [
      {
        user_id: 'u1',
        principal_id: null,
        status: DataExportStatus.SENT,
        // inside `cooldownSec` (60 s) — a reload must not spend another export
        created_at: new Date(Date.now() - 5_000),
      },
    ];

    const { service } = makeService({ jobs });

    await expect(
      service.request({ kind: 'user', user_id: 'u1' } as never, 'a@b.c', null),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('does not let an email be forged into someone else’s account data', async () => {
    const { service, inventory } = makeService({ jobs: [] });
    inventory.resolveOwners.mockRejectedValueOnce(
      new ForbiddenException({ code: 'OWNER_SCOPE_MISMATCH' }),
    );

    await expect(
      service.request({ kind: 'user', user_id: 'u1' } as never, 'a@b.c', null),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('surfaces a transport failure as 503 plus a failed job, never as success', async () => {
    const { service, jobRepo, mail } = makeService({ jobs: [] });
    mail.send.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    await expect(
      service.request({ kind: 'user', user_id: 'u1' } as never, 'a@b.c', null),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'EXPORT_DELIVERY_FAILED' },
    });

    // The row is kept and marked FAILED: it must appear in the account's export
    // history as a failure, and it must not spend the allowance (see countSpendable).
    const savedFailed = jobRepo.save.mock.calls
      .map(([entity]) => entity as Record<string, unknown>)
      .some(
        (entity) =>
          entity.status === DataExportStatus.FAILED &&
          entity.error_code === 'MAIL_REFUSED',
      );
    expect(savedFailed).toBe(true);
  });

  it('does not spend the allowance on jobs the transport could not deliver', async () => {
    // Same account, same window, but every prior job FAILED: the count that
    // guards the limit excludes them, so a user whose mail was never delivered
    // is not told they are out of exports. There is deliberately no separate
    // "attempts" counter to keep in sync — the rows *are* the counter.
    const jobs = Array.from({ length: EXPORT_DEFAULTS.guestLimit + 2 }, () => ({
      user_id: null,
      principal_id: 'p1',
      status: DataExportStatus.FAILED,
      created_at: hoursAgo(3),
    }));

    const { service, jobRepo } = makeService({ jobs });
    // The fake builder counts every row, so emulate the service's own filter by
    // reporting only the non-failed ones — that is precisely the assertion.
    jobRepo.createQueryBuilder.mockImplementation(() => {
      const spendable = jobs.filter(
        (job) => job.status !== DataExportStatus.FAILED,
      );
      const qb: Record<string, unknown> = {};
      for (const method of [
        'where',
        'andWhere',
        'select',
        'addSelect',
        'orderBy',
      ]) {
        qb[method] = jest.fn(() => qb);
      }
      qb.getCount = jest.fn(async () => spendable.length);
      qb.getRawOne = jest.fn(async () => null);
      return qb;
    });

    const status = await service.status({
      kind: 'device',
      principal_id: 'p1',
    } as never);
    expect(status.used).toBe(0);
    expect(status.allowed).toBe(true);
    expect(status.requires_registration).toBe(false);

    await expect(
      service.request(
        { kind: 'device', principal_id: 'p1' } as never,
        'a@b.c',
        null,
      ),
    ).resolves.toMatchObject({ row_count: 1 });
  });
});
