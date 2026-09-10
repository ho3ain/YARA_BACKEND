import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { AuthService } from './auth.service';
import { User } from '../../entities/auth/user.entity';

/**
 * OPS-010 — the login-side half of staff provisioning: a suspended account
 * must not be able to start (or restart) a session, and the refusal must not
 * leak the suspension to a caller that cannot present the right password.
 */
describe('AuthService.validateUser — suspended accounts (OPS-010)', () => {
  const password = 'Sup3r-Secret!';
  const salt = '0123456789abcdef0123456789abcdef';
  let passwordHash: string;
  let users: { findOne: jest.Mock };

  const makeUser = (overrides: Record<string, unknown> = {}): User =>
    ({
      user_id: 'u-1',
      email: 'agent@yara.example',
      phone_number: '+989120000001',
      password_hash: passwordHash,
      salt,
      role: 'support',
      status: 'active',
      ...overrides,
    }) as unknown as User;

  const makeService = () =>
    new AuthService(
      users as unknown as never,
      {} as unknown as never,
      {} as unknown as never,
      {} as JwtService,
    );

  beforeAll(async () => {
    // Canonical digest — exactly what AuthService.register* writes.
    passwordHash = await bcrypt.hash(password + salt, 12);
  });

  beforeEach(() => {
    users = { findOne: jest.fn() };
  });

  it('accepts an active account with valid credentials', async () => {
    const user = makeUser();
    users.findOne.mockResolvedValue(user);

    await expect(makeService().validateUser('agent@yara.example', password)).resolves.toBe(user);
  });

  it('refuses a suspended account with 401 after the password verifies', async () => {
    users.findOne.mockResolvedValue(makeUser({ status: 'suspended' }));

    await expect(makeService().validateUser('agent@yara.example', password)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does not reveal suspension to a caller with the wrong password', async () => {
    users.findOne.mockResolvedValue(makeUser({ status: 'suspended' }));

    await expect(makeService().validateUser('agent@yara.example', 'wrong-Passw0rd!')).rejects.toThrow(
      'Invalid email or password',
    );
  });

  it('refuses an unknown account with the same generic message', async () => {
    users.findOne.mockResolvedValue(null);

    await expect(makeService().validateUser('nobody@yara.example', password)).rejects.toThrow(
      'Invalid email or password',
    );
  });
});
