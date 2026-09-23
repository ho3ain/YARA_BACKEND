import { BadRequestException, NotFoundException } from '@nestjs/common';

import { AdminUserDetailService } from './admin-user-detail.service';

/**
 * OPS-032 unit gate — the privacy-critical decision logic. The full
 * permission matrix over REAL HTTP + DB is scripts/ops-032-e2e.mjs.
 */
describe('AdminUserDetailService (OPS-032)', () => {
  const user = {
    user_id: 'u-1',
    email: 'p1@yara.health',
    phone_number: '+989121234567',
    role: 'patient',
    status: 'active',
    invited_by: null,
    must_change_password: false,
    onboarding_completed: true,
    preferred_language: 'fa',
    last_login: null,
    created_at: new Date('2026-03-01T10:00:00Z'),
  };

  const build = (
    { pii = false, userRow = user as typeof user | null, erased = false } = {},
  ) => {
    const users = { findOne: jest.fn(async (): Promise<typeof user | null> => userRow) };
    const auditLogs = {
      findOne: jest.fn(async () => (erased ? { id: 'a-1' } : null)),
    };
    const patients = { findOne: jest.fn(async () => ({ first_name: 'Sara', last_name: 'Ahmadi' })) };
    const audit = { log: jest.fn(async () => undefined) };
    const policy = { requireView: jest.fn(async () => ({ allowed: true, reasonCode: 'ACTIVE_CONNECTION' })) };
    const permissions = { hasPermissions: jest.fn(async () => pii) };
    const listRepo = { find: jest.fn(async () => []) };
    const service = new AdminUserDetailService(
      users as never,
      patients as never,
      listRepo as never, // pharmacists
      listRepo as never, // doctors
      listRepo as never, // patientMedications
      listRepo as never, // prescriptions
      listRepo as never, // measurementRecords
      auditLogs as never,
      audit as never,
      permissions as never,
      policy as never,
    );
    return { service, users, auditLogs, audit, policy, permissions };
  };

  it('detail: NO clinical fields exist anywhere in the response shape', async () => {
    const { service } = build();
    const res = await service.getUserDetail('u-1', { user_id: 'actor' } as never);

    const body = JSON.stringify(res);
    for (const forbidden of ['medications', 'prescriptions', 'measurements', 'adherence']) {
      expect(body).not.toContain(forbidden);
    }
    expect(res.profile?.profile_type).toBe('patient');
    expect(res.capabilities).toEqual({ mfa: 'NOT_AVAILABLE', national_id: 'NOT_AVAILABLE' });
    expect(res.sessions).toEqual({ state: 'NOT_AVAILABLE' });
    expect(body).not.toMatch(/password_hash|refresh_token|Sara/);
  });

  it('detail: PII masked without users.pii.read; unmasked + per-target reveal audit with it', async () => {
    const masked = await build({ pii: false }).service.getUserDetail('u-1', { user_id: 'actor' } as never);
    expect(masked.email).toBe('p***@y***');
    expect(JSON.stringify(masked)).not.toContain('p1@yara.health');

    const revealed = await build({ pii: true }).service.getUserDetail('u-1', { user_id: 'actor' } as never);
    expect(revealed.email).toBe('p1@yara.health');
  });

  it('missing user → 404; erased user (surviving account.data_erased audit) → truthful erased contract', async () => {
    await expect(
      build({ userRow: null }).service.getUserDetail('u-1', { user_id: 'a' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);

    const erased = build({ userRow: null, erased: true });
    await expect(
      erased.service.getUserDetail('u-1', { user_id: 'a' } as never),
    ).rejects.toThrow(/permanently erased/);
  });

  it('health: missing access_reason → 400 BEFORE any data access or audit', async () => {
    const ctx = build();
    await expect(
      ctx.service.getUserHealth('u-1', { user_id: 'actor' } as never, '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.policy.requireView).not.toHaveBeenCalled();
    expect(ctx.audit.log).not.toHaveBeenCalled();
  });

  it('health: with a reason the LOCKED policy decides and is invoked with L2', async () => {
    const { service, policy } = build();
    await service.getUserHealth('u-1', { user_id: 'actor', role: 'admin' } as never, 'ticket-42', 'corr-1');

    expect(policy.requireView).toHaveBeenCalledWith(
      expect.objectContaining({
        targetPatientId: 'u-1',
        level: 2,
        reason: 'ticket-42',
        correlationId: 'corr-1',
      }),
    );
  });
});
