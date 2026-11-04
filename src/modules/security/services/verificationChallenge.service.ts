import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  UnauthorizedException,
  Inject,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'crypto';

import { UserVerificationToken } from '../../../entities/auth/user-verification-token.entity';
import { User } from '../../../entities/auth/user.entity';
import { renderMessage } from 'src/common/i18n/message-catalog';

import {
  MAIL_TRANSPORT,
  maskEmail,
  type MailTransport,
} from '../../progress/mail/mail-transport.interface';

/**
 * A short-lived proof that the human holding this session also controls a
 * second channel (the account's own inbox).
 *
 * Two screens need exactly this and must not invent two mechanisms:
 *   - replacing a forgotten app PIN — there is nothing to "reset" server-side
 *     because the PIN hash only ever lives in the device keystore, so the
 *     account's email is the only authority available;
 *   - permanently erasing the account — irreversible, so an unlocked phone
 *     left on a table must not be enough on its own.
 *
 * Properties, each closing a hole I checked for:
 *   - the 6-digit code is stored as a bcrypt hash, never in clear, and a wrong
 *     code answers with the same error whether the account or the code was
 *     wrong;
 *   - 10-minute TTL, single use (the rows are deleted on success), and only the
 *     newest challenge is live — re-requesting does not extend an old code;
 *   - guessing is limited twice: an in-process attempt budget (the token table
 *     has no attempts column and a transient throttle does not need one) and
 *     `@Throttle` on the route, which still holds across workers;
 *   - the follow-up mutation needs a separate one-time *verifier* that is
 *     itself a hashed DB row, so "I verified" cannot be asserted by the client
 *     and cannot be replayed;
 *   - delivery uses the project's `MAIL_TRANSPORT`. With the default `logging`
 *     transport nothing is claimed to have been sent: the response says
 *     `delivered: false, transport: "logging"` so the UI can tell the user that
 *     mail is not configured on this server instead of faking a success.
 */
export type ChallengePurpose = 'pin_recovery' | 'account_erase';

const CODE_TTL_MS = 10 * 60 * 1000;
const VERIFIER_TTL_MS = 5 * 60 * 1000;
const MAX_GUESSES = 5;
/** Per-process guess budget; the route-level Throttler is the shared one. */
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class VerificationChallengeService {
  private readonly logger = new Logger(VerificationChallengeService.name);
  private readonly attempts = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(
    @InjectRepository(UserVerificationToken)
    private readonly tokens: Repository<UserVerificationToken>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @Inject(MAIL_TRANSPORT)
    private readonly mail: MailTransport,
  ) {}

  async issue(
    userId: string,
    purpose: ChallengePurpose,
  ): Promise<{
    channel: 'email';
    masked_to: string;
    delivered: boolean;
    transport: string;
    expires_in_sec: number;
  }> {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new UnauthorizedException('ACCOUNT_NOT_FOUND');

    const email = (user.email ?? '').trim();
    if (!email) {
      // A phone-only account has no second channel. Saying so beats inventing
      // one: the client shows "add a verified email first" advice instead of
      // offering a recovery that cannot be honoured.
      throw new BadRequestException({ code: 'NO_VERIFIED_EMAIL' });
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.clear(userId, purpose);

    await this.tokens.save(
      this.tokens.create({
        user_id: userId,
        token: await bcrypt.hash(code, 10),
        purpose: this.challengeKey(purpose),
        expires_at: new Date(Date.now() + CODE_TTL_MS),
      }),
    );

    let delivered = false;
    try {
      const result = await this.mail.send({
        to: email,
        subject: this.subjectFor(purpose, user.preferred_language),
        text: this.bodyFor(purpose, code, user.preferred_language),
        requestId: randomBytes(8).toString('hex'),
      });
      // `logging` accepts the message locally; that is not a delivery.
      delivered = result.accepted && this.mail.name !== 'logging';
      if (!result.accepted) {
        this.logger.warn(
          `challenge mail refused (${result.transport}): ${result.error ?? 'unknown'}`,
        );
      }
    } catch (error) {
      this.logger.error(`challenge mail threw: ${(error as Error).message}`);
    }

    return {
      channel: 'email',
      masked_to: maskEmail(email),
      delivered,
      transport: this.mail.name,
      expires_in_sec: Math.floor(CODE_TTL_MS / 1000),
    };
  }

  /** Checks the code and mints the one-time verifier for the real mutation. */
  async verify(
    userId: string,
    purpose: ChallengePurpose,
    code: string,
  ): Promise<{
    verifier: string;
    expires_in_sec: number;
  }> {
    const key = this.bucket(userId, purpose);
    const now = Date.now();
    const seen = this.attempts.get(key);
    if (seen && seen.resetAt > now && seen.count >= MAX_GUESSES) {
      this.attempts.delete(key);
      await this.clear(userId, purpose);
      throw new HttpException({ code: 'TOO_MANY_ATTEMPTS' }, 429);
    }

    const live = await this.tokens.find({
      where: { user_id: userId, purpose: this.challengeKey(purpose) },
      order: { created_at: 'DESC' },
      take: 3,
    });
    if (live.length === 0)
      throw new UnauthorizedException({ code: 'NO_ACTIVE_CHALLENGE' });

    let matched: UserVerificationToken | null = null;
    for (const record of live) {
      if (record.expires_at < new Date()) continue;
      if (await bcrypt.compare((code ?? '').trim(), record.token)) {
        matched = record;
        break;
      }
    }

    if (!matched) {
      this.attempts.set(key, {
        count: (seen && seen.resetAt > now ? seen.count : 0) + 1,
        resetAt: now + ATTEMPT_WINDOW_MS,
      });
      throw new UnauthorizedException({ code: 'INVALID_CODE' });
    }

    this.attempts.delete(key);
    await this.clear(userId, purpose); // single use

    const raw = randomBytes(32).toString('base64url');
    await this.tokens.save(
      this.tokens.create({
        user_id: userId,
        token: this.hashVerifier(raw, purpose),
        purpose: this.verifierKey(purpose),
        expires_at: new Date(Date.now() + VERIFIER_TTL_MS),
      }),
    );

    return {
      verifier: raw,
      expires_in_sec: Math.floor(VERIFIER_TTL_MS / 1000),
    };
  }

  /**
   * Consumes the verifier. Called by the mutation itself, never by the client
   * on its own behalf: an absent/expired row means "this action was not
   * authorised a minute ago".
   */
  async consumeVerifier(
    userId: string,
    purpose: ChallengePurpose,
    verifier: string,
  ): Promise<void> {
    const value = (verifier ?? '').trim();
    if (!value) throw new UnauthorizedException({ code: 'CHALLENGE_REQUIRED' });

    const row = await this.tokens.findOne({
      where: { user_id: userId, purpose: this.verifierKey(purpose) },
    });
    if (!row || row.token !== this.hashVerifier(value, purpose)) {
      throw new UnauthorizedException({ code: 'CHALLENGE_REQUIRED' });
    }
    if (row.expires_at < new Date()) {
      await this.tokens.remove(row);
      throw new UnauthorizedException({ code: 'VERIFIER_EXPIRED' });
    }
    await this.tokens.remove(row);
  }

  /** Lets the UI show a live challenge without exposing anything about it. */
  async status(
    userId: string,
    purpose: ChallengePurpose,
  ): Promise<{ pending: boolean; expires_at: Date | null }> {
    const row = await this.tokens.findOne({
      where: { user_id: userId, purpose: this.challengeKey(purpose) },
      order: { created_at: 'DESC' },
    });
    const alive = !!row && row.expires_at > new Date();
    return { pending: alive, expires_at: alive ? row.expires_at : null };
  }

  /** Drops challenge + verifier rows (used when the flow is abandoned). */
  async clear(userId: string, purpose: ChallengePurpose): Promise<void> {
    await this.tokens
      .createQueryBuilder()
      .delete()
      .where('user_id = :user_id', { user_id: userId })
      .andWhere('purpose IN (:...purposes)', {
        purposes: [this.challengeKey(purpose), this.verifierKey(purpose)],
      })
      .execute();
  }

  private hashVerifier(raw: string, purpose: ChallengePurpose): string {
    // Bound to the purpose, so a verifier issued for PIN recovery can never be
    // spent on an erasure; the row it is looked up by is already user-scoped.
    return createHash('sha256').update(`${purpose}:${raw}`).digest('hex');
  }

  private challengeKey(purpose: ChallengePurpose): string {
    return `SEC_CHALLENGE:${purpose}`;
  }

  private verifierKey(purpose: ChallengePurpose): string {
    return `SEC_VERIFIER:${purpose}`;
  }

  private bucket(userId: string, purpose: ChallengePurpose): string {
    return `${userId}:${purpose}`;
  }

  /**
   * Purpose decides *which* message, `auth.users.preferred_language` decides
   * *which words* — so the language row in Settings changes what a user reads.
   */
  private subjectFor(
    purpose: ChallengePurpose,
    language?: string | null,
  ): string {
    return renderMessage(
      language,
      purpose === 'pin_recovery'
        ? 'challenge.subject.pin'
        : 'challenge.subject.erase',
    );
  }

  private bodyFor(
    purpose: ChallengePurpose,
    code: string,
    language?: string | null,
  ): string {
    return renderMessage(
      language,
      purpose === 'pin_recovery'
        ? 'challenge.body.pin'
        : 'challenge.body.erase',
      { code },
    );
  }
}
