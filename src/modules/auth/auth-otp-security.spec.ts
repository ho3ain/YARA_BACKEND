import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { AuthService } from './auth.service';
import { User } from '../../entities/auth/user.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';

/**
 * RELEASE-VERIFICATION regression suite — SEC-01 / SEC-02 / SEC-03 / TRUTH-01.
 *
 * These four tests exist because an independent audit of the phone-OTP path
 * found defects that no previous suite covered. Each `it` below is the
 * regression guard for one specific defect; the defect ids match
 * docs/release/RELEASE-BUG-LEDGER.md.
 *
 *   SEC-01  `requestOtp` honoured `AUTH_DEV_BYPASS=true` with NO production
 *           gate, while `AuthController.devLogin` did gate on NODE_ENV. A
 *           leaked flag in production therefore issued the well-known code
 *           123456 for EVERY phone number — a total authentication bypass.
 *   SEC-02  The generated OTP and the full MSISDN were written to stdout with
 *           `console.log`, persisting a live credential plus PII into logs.
 *   SEC-03  The OTP was drawn from `Math.random()`, which is not a CSPRNG.
 *   TRUTH-01 The endpoint answered "OTP sent successfully" although no SMS
 *           provider is implemented at all — a fake provider success.
 *
 * The generated code is never returned to the caller (correctly), so these
 * tests observe it indirectly through the bcrypt hash handed to
 * `verificationTokens.create`, exactly as the real flow stores it.
 */
describe('AuthService.requestOtp — OTP security contract (SEC-01/02/03, TRUTH-01)', () => {
  const PHONE = '+989120000001';

  type CapturedToken = { token: string; purpose: string };

  let users: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let verificationTokens: {
    find: jest.Mock;
    delete: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let captured: CapturedToken[];
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let randomSpy: jest.SpyInstance;
  let envBackup: NodeJS.ProcessEnv;

  const makeUser = (): User =>
    ({
      user_id: 'u-otp-1',
      phone_number: PHONE,
      role: 'patient',
      status: 'active',
      onboarding_completed: false,
    }) as unknown as User;

  const makeService = () =>
    new AuthService(
      users as unknown as never,
      {} as unknown as never,
      verificationTokens as unknown as never,
      {} as JwtService,
    );

  /** The plaintext code that was stored (hashed) by the last requestOtp call. */
  const storedCodeMatches = async (candidate: string): Promise<boolean> => {
    expect(captured).toHaveLength(1);
    return bcrypt.compare(candidate, captured[0].token);
  };

  beforeEach(() => {
    envBackup = { ...process.env };
    captured = [];

    users = {
      findOne: jest.fn().mockResolvedValue(makeUser()),
      create: jest.fn().mockImplementation((x) => x),
      save: jest.fn().mockImplementation(async (x) => x),
    };
    verificationTokens = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockImplementation((x: CapturedToken) => {
        captured.push(x);
        return x as unknown as UserVerificationToken;
      }),
      save: jest.fn().mockImplementation(async (x) => x),
    };

    // Capture everything the service emits so SEC-02 can assert on it.
    logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    // SEC-03: if the implementation ever falls back to Math.random for the
    // code, this spy records it.
    randomSpy = jest.spyOn(Math, 'random');
  });

  afterEach(() => {
    process.env = envBackup;
    logSpy.mockRestore();
    warnSpy.mockRestore();
    randomSpy.mockRestore();
    jest.restoreAllMocks();
  });

  describe('SEC-01 — the development bypass must never arm in production', () => {
    it('refuses the well-known 123456 code when NODE_ENV=production even with AUTH_DEV_BYPASS=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.AUTH_DEV_BYPASS = 'true';

      await makeService().requestOtp(PHONE);

      // This is the whole vulnerability: before the fix the stored hash was
      // bcrypt('123456') for every caller, so any phone number could be taken
      // over with a code published in the source tree.
      await expect(storedCodeMatches(AuthService.DEV_FIXED_OTP)).resolves.toBe(
        false,
      );
    });

    it('still produces a well-formed 6-digit code in production with the bypass flag set', async () => {
      process.env.NODE_ENV = 'production';
      process.env.AUTH_DEV_BYPASS = 'true';

      // `bcrypt.hash` is a native binding and cannot be redefined by
      // jest.spyOn, so the generated code is observed at its source: the
      // service's own generator, wrapped to record its real (unmocked) output.
      // The stored hash is then compared against that value, which proves the
      // generator's output is really what gets persisted — end-to-end wiring,
      // not just the helper in isolation.
      const generated: string[] = [];
      const original = (AuthService.prototype as any).generateOtpCode;
      (AuthService.prototype as any).generateOtpCode = function (
        this: AuthService,
      ) {
        const code = original.call(this) as string;
        generated.push(code);
        return code;
      };
      try {
        await makeService().requestOtp(PHONE);
      } finally {
        (AuthService.prototype as any).generateOtpCode = original;
      }

      // Production must keep working — it must just not be bypassable.
      expect(generated).toHaveLength(1);
      expect(generated[0]).toMatch(/^\d{6}$/);
      expect(generated[0]).not.toBe(AuthService.DEV_FIXED_OTP);
      await expect(storedCodeMatches(generated[0])).resolves.toBe(true);
    });

    it('arms the deterministic QA code outside production when AUTH_DEV_BYPASS=true', async () => {
      process.env.NODE_ENV = 'development';
      process.env.AUTH_DEV_BYPASS = 'true';

      await makeService().requestOtp(PHONE);

      // Required so a QA environment can drive the login flow without an SMS
      // provider — see docs/release/TEMP-QA-ACCESS.md.
      await expect(storedCodeMatches(AuthService.DEV_FIXED_OTP)).resolves.toBe(
        true,
      );
    });

    it('does not arm the bypass outside production when the flag is absent', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.AUTH_DEV_BYPASS;

      await makeService().requestOtp(PHONE);

      await expect(storedCodeMatches(AuthService.DEV_FIXED_OTP)).resolves.toBe(
        false,
      );
    });
  });

  describe('SEC-03 — the code must come from a CSPRNG', () => {
    it('never calls Math.random while generating an OTP', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_DEV_BYPASS;

      await makeService().requestOtp(PHONE);

      expect(randomSpy).not.toHaveBeenCalled();
    });

    it('generates distinct codes across requests (not a constant)', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_DEV_BYPASS;

      // bcrypt salts every hash, so comparing hashes would pass even for a
      // constant code. Capture the plaintext at the generator instead — that
      // is the value whose entropy actually matters.
      const plaintext: string[] = [];
      const original = (AuthService.prototype as any).generateOtpCode;
      (AuthService.prototype as any).generateOtpCode = function (
        this: AuthService,
      ) {
        const code = original.call(this) as string;
        plaintext.push(code);
        return code;
      };

      const service = makeService();
      try {
        for (let i = 0; i < 5; i++) {
          await service.requestOtp(PHONE);
        }
      } finally {
        (AuthService.prototype as any).generateOtpCode = original;
      }

      expect(plaintext).toHaveLength(5);
      plaintext.forEach((c) => expect(c).toMatch(/^\d{6}$/));
      // Five independent CSPRNG draws over a 10^6 space must not all collide.
      expect(new Set(plaintext).size).toBeGreaterThan(1);
    });
  });

  describe('SEC-02 — no credential or full PII in logs', () => {
    it('does not write the OTP code or the full phone number to any log', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_DEV_BYPASS;

      await makeService().requestOtp(PHONE);

      const emitted = [...logSpy.mock.calls, ...warnSpy.mock.calls]
        .flat()
        .filter((x): x is string => typeof x === 'string')
        .join('\n');

      expect(emitted.length).toBeGreaterThan(0); // it does log — just safely
      // The full MSISDN must not appear unmasked.
      expect(emitted).not.toContain(PHONE);
      expect(emitted).not.toContain('9120000001');
      // No 6-digit run may appear, which is how the code would leak.
      expect(emitted).not.toMatch(/\b\d{6}\b/);
      // Legacy console output must be gone entirely.
      expect(emitted).not.toContain('Sent OTP');
    });
  });

  describe('AUTH-OTP-CONSOLE — opt-in console print for provider-less local dev', () => {
    // The plaintext code never reaches the caller, so — exactly like the
    // SEC-03 tests above — it is observed at its source: the service's own
    // generator, wrapped to record its real (unmocked) output.
    const runCapturingCode = async (
      run: () => Promise<{ message: string }>,
    ): Promise<string> => {
      let printed = '';
      const original = (AuthService.prototype as any).generateOtpCode;
      (AuthService.prototype as any).generateOtpCode = function (
        this: AuthService,
      ) {
        const code = original.call(this) as string;
        printed = code;
        return code;
      };
      try {
        await run();
      } finally {
        (AuthService.prototype as any).generateOtpCode = original;
      }
      return printed;
    };

    const emittedLogs = (): string =>
      [...logSpy.mock.calls, ...warnSpy.mock.calls]
        .flat()
        .filter((x): x is string => typeof x === 'string')
        .join('\n');

    it('prints the exact generated code (masked phone only) when enabled outside production', async () => {
      process.env.NODE_ENV = 'development';
      process.env.AUTH_OTP_CONSOLE = 'true';
      delete process.env.AUTH_DEV_BYPASS;

      const code = await runCapturingCode(() =>
        makeService().requestOtp(PHONE),
      );

      expect(code).toMatch(/^\d{6}$/);
      expect(emittedLogs()).toContain(code);
      // The print is for a human at the server console — it must still
      // never publish the full MSISDN next to the code.
      expect(emittedLogs()).not.toContain(PHONE);
      expect(emittedLogs()).not.toContain('9120000001');
    });

    it('never prints the code in production, even with the flag set', async () => {
      process.env.NODE_ENV = 'production';
      process.env.AUTH_OTP_CONSOLE = 'true';
      delete process.env.AUTH_DEV_BYPASS;

      const code = await runCapturingCode(() =>
        makeService().requestOtp(PHONE),
      );

      expect(code).toMatch(/^\d{6}$/);
      expect(emittedLogs()).not.toContain(code);
      expect(emittedLogs()).not.toMatch(new RegExp(`\\b${code}\\b`));
    });

    it('does not print when the flag is absent — the SEC-02 default holds', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.AUTH_OTP_CONSOLE;
      delete process.env.AUTH_DEV_BYPASS;

      const code = await runCapturingCode(() =>
        makeService().requestOtp(PHONE),
      );

      expect(emittedLogs()).not.toContain(code);
      expect(emittedLogs()).not.toMatch(/\b\d{6}\b/);
    });

    it('tells the caller the code is on the server console while the print is active', async () => {
      process.env.NODE_ENV = 'development';
      process.env.AUTH_OTP_CONSOLE = 'true';
      delete process.env.AUTH_DEV_BYPASS;

      const res = await makeService().requestOtp(PHONE);

      expect(res.message).toMatch(/console/i);
      expect(res.message).not.toMatch(/sent successfully/i);
      // src/lib/api/endpoints/auth.ts types this call as `{ message: string }`.
      expect(Object.keys(res)).toEqual(['message']);
    });
  });

  describe('TRUTH-01 — delivery claims must be truthful', () => {
    it('does not claim the OTP was sent when no SMS provider is configured', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_DEV_BYPASS;
      delete process.env.SMS_PROVIDER;
      delete process.env.SMS_API_KEY;

      const res = await makeService().requestOtp(PHONE);

      expect(res.message).not.toMatch(/sent successfully/i);
      expect(res.message).toMatch(/not delivered|no sms provider/i);
      // The operator must be able to see the misconfiguration.
      expect(warnSpy).toHaveBeenCalled();
    });

    it('keeps the response shape the mobile client depends on', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_DEV_BYPASS;

      const res = await makeService().requestOtp(PHONE);

      // src/lib/api/endpoints/auth.ts types this call as `{ message: string }`.
      expect(typeof res.message).toBe('string');
      expect(Object.keys(res)).toEqual(['message']);
    });
  });
});
