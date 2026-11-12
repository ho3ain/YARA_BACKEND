import { Logger } from '@nestjs/common';
import {
  assertCorsOriginsAllowed,
  createCorsOriginCallback,
  describeCorsDecision,
  resolveCorsOrigins,
  resolveCorsOriginsWithLogging,
} from './cors-origin.policy';

/**
 * RV-B017 / CORSCFG-001 regression.
 *
 * `main.ts` used to install an origin callback whose first branch was
 * `allowedOrigins.length === 0 || allowedOrigins.includes('*')` → allow. An
 * unset `CORS_ORIGINS` therefore allowed EVERY browser origin with
 * `credentials: true`, while the file's own comment and its startup banner
 * (`(empty - reject all)`) claimed the opposite. These tests pin the fail-closed
 * replacement, with the misconfiguration cases first because they are the ones
 * that protect credentialed responses.
 */

/** Invoke the callback and capture exactly what Express/CORS would receive. */
function run(
  resolver: ReturnType<typeof createCorsOriginCallback>,
  origin: string | undefined,
): { error: Error | null; allow: boolean | undefined } {
  let captured: { error: Error | null; allow: boolean | undefined } = {
    error: null,
    allow: undefined,
  };
  resolver(origin, (error, allow) => {
    captured = { error, allow };
  });
  return captured;
}

describe('cors origin policy (CORSCFG-001 / RV-B017)', () => {
  describe('an unconfigured allowlist must fail CLOSED', () => {
    it('rejects a browser origin when CORS_ORIGINS is missing entirely', () => {
      // This is the exact configuration that used to allow all origins.
      const decision = resolveCorsOrigins({ nodeEnv: 'production' });
      expect(decision.failClosedEmpty).toBe(true);
      expect(decision.wildcardAllowed).toBe(false);

      const result = run(
        createCorsOriginCallback(decision),
        'https://evil.example.com',
      );
      expect(result.error).toBeInstanceOf(Error);
      expect(result.allow).toBeUndefined();
    });

    it.each([undefined, '', '   ', ',,,', ' , '])(
      'rejects browser origins for the raw value %p',
      (corsOrigins) => {
        const decision = resolveCorsOrigins({
          nodeEnv: 'production',
          corsOrigins,
        });
        expect(decision.failClosedEmpty).toBe(true);
        expect(
          run(createCorsOriginCallback(decision), 'https://evil.example.com')
            .error,
        ).toBeInstanceOf(Error);
      },
    );

    it('still allows requests with no Origin header (curl, server-to-server)', () => {
      const decision = resolveCorsOrigins({ nodeEnv: 'production' });
      const result = run(createCorsOriginCallback(decision), undefined);
      expect(result.error).toBeNull();
      expect(result.allow).toBe(true);
    });

    it('treats an unknown or empty NODE_ENV as production', () => {
      // A stray `staging`/`qa`/unset environment must not inherit the
      // development wildcard.
      expect(resolveCorsOrigins({ nodeEnv: 'staging' }).isProduction).toBe(
        true,
      );
      expect(resolveCorsOrigins({ nodeEnv: '' }).isProduction).toBe(true);
      expect(resolveCorsOrigins({}).isProduction).toBe(true);
      expect(resolveCorsOrigins({ nodeEnv: 'development' }).isProduction).toBe(
        false,
      );
    });

    it('fails closed in production even when only a refused wildcard was set', () => {
      const decision = resolveCorsOrigins({
        nodeEnv: 'production',
        corsOrigins: '*',
      });
      expect(decision.wildcardAllowed).toBe(false);
      expect(decision.refusedInProduction).toBe(true);
      expect(decision.failClosedEmpty).toBe(true);
    });
  });

  describe('the wildcard is a development-only opt-in', () => {
    it('refuses CORS_ORIGINS=* at boot in production', () => {
      const decision = resolveCorsOrigins({
        nodeEnv: 'production',
        corsOrigins: '*',
      });
      expect(() => assertCorsOriginsAllowed(decision)).toThrow(
        /CORS_ORIGINS=\* is not allowed in production/,
      );
      expect(() =>
        resolveCorsOriginsWithLogging(
          { nodeEnv: 'production', corsOrigins: '*' },
          new Logger(),
        ),
      ).toThrow(/not allowed in production/);
    });

    it('honours CORS_ORIGINS=* outside production and says so loudly', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const decision = resolveCorsOriginsWithLogging({
        nodeEnv: 'development',
        corsOrigins: '*',
      });
      expect(decision.wildcardAllowed).toBe(true);
      expect(
        run(createCorsOriginCallback(decision), 'https://anything.example')
          .allow,
      ).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('allows EVERY origin'),
      );
      warn.mockRestore();
    });
  });

  describe('an explicit allowlist matches exactly', () => {
    const decision = resolveCorsOrigins({
      nodeEnv: 'production',
      corsOrigins:
        ' https://panel.example.com , https://panel.example.com,https://app.example.com ',
    });

    it('trims whitespace and de-duplicates entries', () => {
      expect(decision.allowedOrigins).toEqual([
        'https://panel.example.com',
        'https://app.example.com',
      ]);
      expect(decision.failClosedEmpty).toBe(false);
    });

    it('allows a listed origin', () => {
      const result = run(
        createCorsOriginCallback(decision),
        'https://panel.example.com',
      );
      expect(result.error).toBeNull();
      expect(result.allow).toBe(true);
    });

    it('denies an unlisted origin', () => {
      const result = run(
        createCorsOriginCallback(decision),
        'https://evil.example.com',
      );
      expect(result.error).toBeInstanceOf(Error);
      expect(result.error?.message).toContain('not allowed by CORS policy');
      expect(result.allow).toBeUndefined();
    });

    it('does not prefix-match or wildcard subdomains', () => {
      const resolver = createCorsOriginCallback(decision);
      expect(
        run(resolver, 'https://panel.example.com.evil.example').error,
      ).toBeInstanceOf(Error);
      expect(run(resolver, 'https://panel.example.co').error).toBeInstanceOf(
        Error,
      );
      expect(run(resolver, 'http://panel.example.com').error).toBeInstanceOf(
        Error,
      );
    });
  });

  describe('the startup banner reports what the policy actually does', () => {
    it('says reject-all only when it really rejects all', () => {
      expect(
        describeCorsDecision(resolveCorsOrigins({ nodeEnv: 'production' })),
      ).toBe('(empty - reject all browser origins)');
    });

    it('names the allowlist when one is configured', () => {
      expect(
        describeCorsDecision(
          resolveCorsOrigins({
            nodeEnv: 'production',
            corsOrigins: 'https://panel.example.com',
          }),
        ),
      ).toBe('https://panel.example.com');
    });

    it('labels the development wildcard as allow-all', () => {
      expect(
        describeCorsDecision(
          resolveCorsOrigins({ nodeEnv: 'development', corsOrigins: '*' }),
        ),
      ).toContain('allow ALL origins');
    });
  });
});
