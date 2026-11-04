import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { AccountEraseService } from './accountErase.service';
import { ERASE_CONFIRM_PHRASE } from '../dto/erase-account-data.dto';
import type { MedicalAuditLog } from 'src/entities/audit/medical-audit-log.entity';
import type { DataInventoryService } from './dataInventory.service';
import type { VerificationChallengeService } from '../../security/services/verificationChallenge.service';
import type { AuthService } from '../../auth/auth.service';
import type { User } from 'src/entities/auth/user.entity';
import type { DataSource, Repository } from 'typeorm';

/**
 * Erasure is the one operation that cannot be undone, so what is checked here is
 * the shape of the promise: the count the user confirmed is the count that goes,
 * every table in the inventory is deleted (not a hand-written subset), the
 * account row goes last, and a survivor is an error rather than a footnote.
 */
function setup(input: {
  user?: Partial<User> | null;
  residual?: Array<{ schema: string; table: string; row_count: number }>;
  secondFactor?: 'password' | 'challenge' | 'none';
}) {
  const before = [
    { schema: 'medication', table: 'intake_logs', row_count: 41 },
    { schema: 'measurement', table: 'records', row_count: 7 },
  ];
  const inventory = {
    resolveOwners: jest
      .fn()
      .mockResolvedValue({ user_id: 'u1', patient_ids: ['p1'] }),
    counts: jest
      .fn()
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(input.residual ?? []),
    deleteStatements: jest.fn().mockResolvedValue([
      {
        sql: 'DELETE FROM medication.intake_logs WHERE patient_id = ANY($1::uuid[])',
        params: [['p1']],
      },
      {
        sql: 'DELETE FROM measurement.records WHERE patient_id = ANY($1::uuid[])',
        params: [['p1']],
      },
    ]),
  };
  const run: Array<{ sql: string; params: unknown[] }> = [];
  const dataSource = {
    transaction: jest.fn(async (work: (manager: unknown) => Promise<void>) => {
      await work({
        query: jest.fn(async (sql: string, params: unknown[]) => {
          run.push({ sql, params });
          return [];
        }),
      });
    }),
  };
  const users = {
    findOne: jest.fn().mockResolvedValue(
      input.user === null
        ? null
        : {
            user_id: 'u1',
            password_hash:
              input.secondFactor === 'password' ? '$2b$10$hash' : null,
            ...input.user,
          },
    ),
  };
  const audit = { create: jest.fn((value: unknown) => value), save: jest.fn() };
  const challenges = {
    consumeVerifier: jest.fn().mockResolvedValue(undefined),
  };
  // The password half of the second factor is delegated on purpose: the stored digest
  // covers `password + salt`, so this service must not own a comparison rule of its own.
  const auth = {
    verifyPassword: jest.fn(
      async (_user: unknown, password: string) =>
        password === 'a-real-password',
    ),
  };

  const service = new AccountEraseService(
    inventory as unknown as DataInventoryService,
    dataSource as unknown as DataSource,
    users as unknown as Repository<User>,
    audit as unknown as Repository<MedicalAuditLog>,
    challenges as unknown as VerificationChallengeService,
    auth as unknown as AuthService,
  );

  return { service, run, audit, challenges, inventory, auth };
}

describe('account erasure', () => {
  it('refuses without the confirmation phrase, and deletes nothing', async () => {
    const { service, run } = setup({ secondFactor: 'challenge' });
    await expect(
      service.erase('u1', { confirm_text: 'حذف کن' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(run).toHaveLength(0);
  });

  it('refuses an account with a password that sends no password', async () => {
    const { service, run } = setup({ secondFactor: 'password' });
    await expect(
      service.erase('u1', { confirm_text: ERASE_CONFIRM_PHRASE }),
    ).rejects.toMatchObject({
      response: { code: 'SECOND_FACTOR_REQUIRED' },
    });
    expect(run).toHaveLength(0);
  });

  it('requires the email challenge when the account has no password', async () => {
    const { service, challenges } = setup({ secondFactor: 'none' });
    await service.erase('u1', {
      confirm_text: ERASE_CONFIRM_PHRASE,
      challenge_verifier: 'v'.repeat(40),
    });
    expect(challenges.consumeVerifier).toHaveBeenCalledWith(
      'u1',
      'account_erase',
      'v'.repeat(40),
    );
  });

  it('does not run when the account cannot be found', async () => {
    const { service, run } = setup({ user: null, secondFactor: 'challenge' });
    await expect(
      service.erase('u1', { confirm_text: ERASE_CONFIRM_PHRASE }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(run).toHaveLength(0);
  });

  it('deletes every inventory table, then the patients, then the account row', async () => {
    const { service, run, audit } = setup({ secondFactor: 'challenge' });
    const result = await service.erase('u1', {
      confirm_text: ERASE_CONFIRM_PHRASE,
      challenge_verifier: 'verifier',
    });

    expect(run.map((statement) => statement.sql)).toEqual([
      'DELETE FROM medication.intake_logs WHERE patient_id = ANY($1::uuid[])',
      'DELETE FROM measurement.records WHERE patient_id = ANY($1::uuid[])',
      'DELETE FROM user_profiles.patients WHERE user_id = $1',
      'DELETE FROM auth.users WHERE user_id = $1',
    ]);
    // The numbers quoted to the user are the ones that were deleted.
    expect(result).toEqual({
      deleted: [
        { table: 'medication.intake_logs', row_count: 41 },
        { table: 'measurement.records', row_count: 7 },
      ],
      total_rows: 48,
    });
    expect(audit.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'account.data_erased' }),
    );
  });

  it('fails loudly when a row survived instead of reporting success', async () => {
    const { service } = setup({
      secondFactor: 'challenge',
      residual: [
        { schema: 'notifications', table: 'notifications', row_count: 3 },
      ],
    });
    await expect(
      service.erase('u1', {
        confirm_text: ERASE_CONFIRM_PHRASE,
        challenge_verifier: 'verifier',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ERASE_INCOMPLETE' }),
    });
  });

  it('rejects a wrong password and leaves the data alone', async () => {
    const { service, run } = setup({ secondFactor: 'password' });
    await expect(
      service.erase('u1', {
        confirm_text: ERASE_CONFIRM_PHRASE,
        password: 'not-the-password',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_CREDENTIALS' },
    });
    expect(run).toHaveLength(0);
  });

  it('checks a supplied password through AuthService, and refuses when it does not verify', async () => {
    const { service, run, auth } = setup({ secondFactor: 'password' });

    await service.erase('u1', {
      confirm_text: ERASE_CONFIRM_PHRASE,
      password: 'a-real-password',
    });
    expect(auth.verifyPassword).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u1' }),
      'a-real-password',
    );

    auth.verifyPassword.mockResolvedValueOnce(false);
    await expect(
      service.erase('u1', {
        confirm_text: ERASE_CONFIRM_PHRASE,
        password: 'wrong',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    // A refused second factor must not have touched a single row.
    const after = setup({ secondFactor: 'password' });
    after.auth.verifyPassword.mockResolvedValue(false);
    await after.service
      .erase('u1', { confirm_text: ERASE_CONFIRM_PHRASE, password: 'wrong' })
      .catch(() => undefined);
    expect(after.run).toHaveLength(0);
  });
});
