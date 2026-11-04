import { ForbiddenException } from '@nestjs/common';

import { AdminUsersService } from './admin-users.service';
import { transactionStub } from '../test-utils/transaction-stub';
import type { OutgoingMail } from '../../progress/mail/mail-transport.interface';
import { UserRole } from '../../auth/enums/user-role.enum';

const ACTOR = { sub: 'admin-1', user_id: 'admin-1', role: UserRole.ADMIN };

function build() {
  const target = {
    user_id: 'u-2',
    email: 'agent@yara.example',
    phone_number: '+989120000001',
    role: UserRole.SUPPORT,
    status: 'active',
    first_name: 'Nova',
    last_name: 'Karimi',
    preferred_language: 'fa',
    must_change_password: false,
    invited_by: null,
    last_login: null,
    created_at: new Date('2026-09-01T00:00:00Z'),
  };
  const users = {
    findOne: jest.fn(async () => ({ ...target })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    create: jest.fn((entity: Record<string, unknown>) => entity),
    count: jest.fn(async () => 2),
  };
  const sessions = { delete: jest.fn(async () => ({ affected: 2 })) };
  const tokens = {
    delete: jest.fn(async () => ({ affected: 1 })),
    create: jest.fn((entity: Record<string, unknown>) => entity),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
  };
  const audit = { log: jest.fn(async () => undefined) };
  const mail = {
    send: jest.fn(async (_mail: OutgoingMail) => ({
      accepted: false,
      transport: 'logging',
      error: 'mail transport is not configured (MAIL_TRANSPORT=logging)',
    })),
  };
  const notifications = { create: jest.fn(async () => []) };
  const service = new AdminUsersService(
    users as never,
    audit as never,
    { hasPermissions: jest.fn(async () => false) } as never,
    mail as never,
    notifications as never,
    transactionStub(users, sessions, tokens),
    sessions as never,
    tokens as never,
  );
  return { service, users, sessions, tokens, audit, mail };
}

describe('AdminUsersService password reset', () => {
  it('stores only a hash, never returns the token, and does not claim delivery', async () => {
    const { service, tokens, audit, mail, sessions } = build();

    const result = await service.requestPasswordReset('u-2', ACTOR);

    expect(tokens.save).toHaveBeenCalledTimes(1);
    const stored = tokens.save.mock.calls[0][0] as {
      token: string;
      purpose: string;
    };
    expect(stored.purpose).toBe('PASSWORD_RESET');
    expect(stored.token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(result)).not.toContain(stored.token);
    expect(result).not.toHaveProperty('temporary_password');
    expect(
      (result.password_reset as { email: { accepted: boolean } }).email
        .accepted,
    ).toBe(false);
    expect(JSON.stringify(result)).not.toContain('ارسال شد');
    expect(sessions.delete).toHaveBeenCalledWith({ user_id: 'u-2' });
    const payload = JSON.stringify(audit.log.mock.calls);
    expect(payload).not.toMatch(/[A-Za-z0-9_-]{40,}/);
    expect(mail.send).toHaveBeenCalledTimes(1);
    const mailed = mail.send.mock.calls[0][0];
    expect(mailed.text.length).toBeGreaterThan(10);
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain(mailed.text);
  });

  it('returns a temporary password once and keeps it out of the audit row', async () => {
    const { service, audit, users } = build();

    const result = await service.issueTemporaryPassword('u-2', ACTOR);

    const password = result.temporary_password as string;
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/[\W_]/);
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain(password);
    expect(JSON.stringify(users.save.mock.calls)).not.toContain(password);
    expect(result).not.toHaveProperty('password_hash');
    expect(result).not.toHaveProperty('salt');
  });

  it('refuses a self reset and audits the denial', async () => {
    const { service, audit, tokens } = build();

    await expect(
      service.requestPasswordReset('admin-1', {
        ...ACTOR,
        sub: 'admin-1',
        user_id: 'u-2',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tokens.save).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.user.password_reset.denied',
        result: 'denied',
      }),
    );
  });
});
