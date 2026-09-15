import {
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { UserSecuritySettings } from '../../../entities/auth/user-security-settings.entity';
import { VerificationChallengeService } from './verificationChallenge.service';

/**
 * Server-side state for the optional 4-digit app lock.
 *
 * What is NOT here: the PIN, its hash, or anything reversible from it. The
 * secret material lives in the device keystore and is verified on-device, which
 * is the only design that can answer "is this phone unlocked?" without a network
 * round-trip when the user is offline.
 *
 * What IS here, and why it has to be:
 *   - `pin_enabled` — an attacker who clears the app's storage must not make the
 *     account look PIN-free on the next device; the client is told "an app lock
 *     is expected but its secret is gone" and forces the recovery flow rather
 *     than silently falling open.
 *   - failure counts and `locked_until` — the lockout follows the account, so
 *     re-installing, clearing data or switching networks does not hand someone a
 *     fresh set of guesses.
 *   - the recovery challenge — see `VerificationChallengeService`; recovery can
 *     only ever *reset* the lock, never read a previous PIN, because there is
 *     nothing here to read.
 *
 * Backoff: the first `FREE_ATTEMPTS` guesses are free (a fumbling owner should
 * not be punished), after which the lock doubles from 30 s up to 15 minutes, and
 * a successful verification clears the counter.
 */
const FREE_ATTEMPTS = 5;
/** Must match the DB column default for auth.user_security_settings.pin_scheme. */
const DEFAULT_PIN_SCHEME = 'local-hash-v1';

const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

export type AppLockState = {
  pin_enabled: boolean;
  pin_scheme: string;
  biometric_enabled: boolean;
  pin_set_at: string | null;
  consecutive_failures: number;
  locked_until: string | null;
  /** Whether a forgotten PIN can be recovered through email at all. */
  recovery_available: boolean;
  /** True when the account expects a PIN but the caller arrives without one. */
  secret_missing: boolean;
};

@Injectable()
export class AppLockService {
  constructor(
    @InjectRepository(UserSecuritySettings)
    private readonly settings: Repository<UserSecuritySettings>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly challenges: VerificationChallengeService,
  ) {}

  async get(userId: string): Promise<AppLockState> {
    const row = await this.findOrCreate(userId);
    const user = await this.users.findOne({ where: { user_id: userId } });

    return {
      pin_enabled: row.pin_enabled,
      pin_scheme: row.pin_scheme,
      biometric_enabled: row.biometric_enabled,
      pin_set_at: row.pin_set_at ? row.pin_set_at.toISOString() : null,
      consecutive_failures: row.consecutive_failures,
      locked_until: row.locked_until && row.locked_until > new Date()
        ? row.locked_until.toISOString()
        : null,
      recovery_available: !!user?.email,
      secret_missing: false, // the client answers this; see `state` on the device
    };
  }

  /** Records that a PIN was created on this device (the hash stays there). */
  async enable(userId: string): Promise<AppLockState> {
    const row = await this.findOrCreate(userId);
    row.pin_enabled = true;
    row.pin_set_at = new Date();
    row.consecutive_failures = 0;
    row.locked_until = null;
    await this.settings.save(row);
    return this.get(userId);
  }

  async disable(userId: string): Promise<AppLockState> {
    const row = await this.findOrCreate(userId);
    row.pin_enabled = false;
    row.biometric_enabled = false;
    row.pin_set_at = null;
    row.consecutive_failures = 0;
    row.locked_until = null;
    await this.settings.save(row);
    // Leaving a live challenge behind after a disable would let it be spent on
    // a later, unrelated recovery.
    await this.challenges.clear(userId, 'pin_recovery');
    return this.get(userId);
  }

  async setBiometric(userId: string, enabled: boolean): Promise<AppLockState> {
    const row = await this.findOrCreate(userId);
    const state = await this.get(userId);
    if (enabled && !state.pin_enabled) {
      throw new HttpException(
        { code: 'BIOMETRIC_REQUIRES_PIN' },
        400,
      );
    }
    row.biometric_enabled = enabled;
    await this.settings.save(row);
    return this.get(userId);
  }

  /** One wrong guess. The response is what the client must obey. */
  async reportFailure(userId: string): Promise<AppLockState & { attempts_left: number | null }> {
    const row = await this.findOrCreate(userId);
    row.consecutive_failures += 1;

    if (row.consecutive_failures >= FREE_ATTEMPTS) {
      const over = row.consecutive_failures - FREE_ATTEMPTS;
      row.locked_until = new Date(
        Date.now() + Math.min(BASE_LOCK_MS * 2 ** over, MAX_LOCK_MS),
      );
    }
    await this.settings.save(row);

    const state = await this.get(userId);
    return {
      ...state,
      attempts_left:
        row.consecutive_failures >= FREE_ATTEMPTS
          ? null
          : FREE_ATTEMPTS - row.consecutive_failures,
    };
  }

  async reportSuccess(userId: string): Promise<AppLockState> {
    const row = await this.findOrCreate(userId);
    if (row.consecutive_failures || row.locked_until) {
      row.consecutive_failures = 0;
      row.locked_until = null;
      await this.settings.save(row);
    }
    return this.get(userId);
  }

  /** Step 2 of "I forgot my PIN": check the code and hand back the verifier. */
  async verifyRecoveryCode(userId: string, code: string) {
    return this.challenges.verify(userId, 'pin_recovery', code);
  }

  /** Step 1 of "I forgot my PIN": email a 6-digit code. */
  async startRecovery(userId: string) {
    const row = await this.findOrCreate(userId);
    if (!row.pin_enabled) {
      throw new HttpException({ code: 'NO_PIN_SET' }, 409);
    }
    return this.challenges.issue(userId, 'pin_recovery');
  }

  /**
   * Step 2: verify the code and wipe the lock.
   *
   * The PIN is destroyed, not revealed — there is no way to read it, and the
   * user sets a new one afterwards. `pin_enabled` stays true so the client must
   * re-enrol rather than ending up unprotected after a recovery.
   */
  async finishRecovery(
    userId: string,
    verifier: string,
  ): Promise<{ reset: true; must_set_new_pin: true }> {
    await this.challenges.consumeVerifier(userId, 'pin_recovery', verifier);

    const row = await this.findOrCreate(userId);
    row.consecutive_failures = 0;
    row.locked_until = null;
    row.pin_set_at = null;
    row.biometric_enabled = false;
    await this.settings.save(row);

    return { reset: true, must_set_new_pin: true };
  }

  private async findOrCreate(userId: string): Promise<UserSecuritySettings> {
    const existing = await this.settings.findOne({ where: { user_id: userId } });
    if (existing) return existing;

    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new NotFoundException('ACCOUNT_NOT_FOUND');

    // FIX: `create()` builds an IN-MEMORY entity only. TypeORM's `default:`
    // values are DATABASE column defaults, so they are absent from the object —
    // `consecutive_failures` came back `undefined`, and reportFailure()'s
    // `row.consecutive_failures += 1` therefore produced NaN, which PostgreSQL
    // rejects:
    //     QueryFailedError: invalid input syntax for type integer: "NaN"
    // Every POST /account/app-lock/failure for an account with no stored row
    // failed with HTTP 500, and because the INSERT never landed the row was
    // never created — so it failed again on every subsequent attempt and the
    // cooldown could NEVER engage. That silently defeated the server-side
    // brute-force throttle this table exists to provide (the documented promise
    // that "failure counts and locked_until follow the account, so re-installing
    // the app does not reset the lockout").
    //
    // Materialize the full default state and persist it, so every caller works
    // with a real row. Values mirror the DB column defaults exactly
    // (pin_enabled=false, pin_scheme='local-hash-v1', biometric_enabled=false,
    // consecutive_failures=0); security_id is left to its uuid_generate_v4()
    // default, as the enable()/disable() paths already rely on.
    const created = this.settings.create({
      user_id: userId,
      pin_enabled: false,
      pin_scheme: DEFAULT_PIN_SCHEME,
      biometric_enabled: false,
      pin_set_at: null,
      consecutive_failures: 0,
      locked_until: null,
      recovery_token_hash: null,
      recovery_expires_at: null,
      recovery_channel: null,
    });

    try {
      return await this.settings.save(created);
    } catch (err) {
      // Lost a race with a concurrent first-time call. The unique index on
      // user_id means the other writer's row is the authoritative one, so read
      // it back instead of surfacing a 500 to the user.
      const raced = await this.settings.findOne({ where: { user_id: userId } });
      if (raced) return raced;
      throw err;
    }
  }
}
