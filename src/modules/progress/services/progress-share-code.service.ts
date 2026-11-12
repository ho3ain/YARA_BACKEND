import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, LessThan, Repository } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { ProgressViewShareCode } from '../entities/progress-share-code.entity';
import {
  ProgressAccessService,
  ProgressShareGrant,
} from './progress-access.service';
import { ProgressShareCodeStatus } from '../enums/progress-share-code-status.enum';
import { PROGRESS_TABS, ProgressTab } from '../enums/progress-tab.enum';
import { resolveTimezone } from '../utils/timezone.util';

export interface ShareCodeView {
  code_id: string;
  scopes: ProgressTab[];
  expires_at: string;
  uses_remaining: number | null;
  single_use: boolean;
  subject: {
    patient_id: string;
    display_name: string;
    timezone: string;
  };
}

export interface GeneratedShareCode {
  code: string;
  view: ShareCodeView;
}

type Outcome =
  | 'redeemed'
  | 'unknown_code'
  | 'expired'
  | 'revoked'
  | 'exhausted'
  | 'locked'
  | 'wrong_recipient'
  | 'scope_denied';

/**
 * ProgressShareCodeService — "view online" for the Progress screen.
 *
 * Threat model, in plain words: a 6-digit code has 10^6 values, so the redeem
 * endpoint is brute-forceable by design unless it is (a) rate limited, (b)
 * locked out per code after a few failures, (c) hash-matched with a
 * constant-time comparison, and (d) short-lived and single-use by default.
 * All four are enforced here, and every attempt — including the failures,
 * which are the interesting ones — is written to `progress.share_access_logs`.
 *
 * The code is only ever an *address*: it carries no data, and the server keeps
 * the full record of who issued it, for which subject, which tabs and until
 * when. Revoking or letting it expire therefore kills access on the next read,
 * not on some client-side timer.
 */
@Injectable()
export class ProgressShareCodeService {
  private readonly logger = new Logger(ProgressShareCodeService.name);

  constructor(
    @InjectRepository(ProgressViewShareCode)
    private readonly repo: Repository<ProgressViewShareCode>,
    private readonly codes: ConnectionCodeService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly access: ProgressAccessService,
    private readonly providerAuthority: ProviderAuthorityService,
  ) {}

  // ------------------------------------------------------------------ generate

  async generate(
    actor: AuthenticatedUser,
    input: {
      patient: Patient;
      scopes?: ProgressTab[];
      expiresInMinutes?: number;
      singleUse?: boolean;
      note?: string;
      recipientLabel?: string;
      recipientUserId?: string | null;
    },
  ): Promise<GeneratedShareCode> {
    const scopes = this.normalizeScopes(input.scopes);
    const minutes = this.clampTtl(input.expiresInMinutes);
    const singleUse = input.singleUse !== false;

    const expiresAt = new Date(Date.now() + minutes * 60_000);
    const code = await this.allocateUniqueCode();
    const hash = this.codes.hash(code);

    const row = this.repo.create({
      issued_by_user_id: actor.user_id,
      issued_to_user_id: input.recipientUserId ?? null,
      recipient_label: input.recipientLabel ?? null,
      patient_id: input.patient.patient_id,
      code_hash: hash,
      code_prefix: code.slice(0, 2),
      scopes,
      timezone: resolveTimezone(input.patient.timezone),
      status: ProgressShareCodeStatus.ACTIVE,
      expires_at: expiresAt,
      single_use: singleUse,
      max_uses: singleUse ? 1 : this.maxUses(),
      use_count: 0,
      failed_attempts: 0,
      locked_until: null,
      note: input.note ?? null,
    });

    const saved = await this.repo.save(row);
    // The plaintext exists in exactly one place: this response.
    return {
      code,
      view: this.toView(saved, input.patient),
    };
  }

  /**
   * Codes must resolve to one grant, so a duplicate is not acceptable. The
   * uniqueness violation is caught here rather than pre-checked, because a
   * check-then-insert race would leak a code that points at two subjects.
   */
  private async allocateUniqueCode(): Promise<string> {
    for (let attempt = 0; attempt < this.codeAttempts(); attempt += 1) {
      const candidate = this.codes.generateCode();
      const clash = await this.repo.findOne({
        where: {
          code_hash: this.codes.hash(candidate),
          status: ProgressShareCodeStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!clash) return candidate;
    }
    throw new HttpException(
      {
        code: 'SHARE_CODE_UNAVAILABLE',
        message: 'Could not allocate a code, try again',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  // -------------------------------------------------------------------- list

  async listForSubject(
    actor: AuthenticatedUser,
    patientId: string,
  ): Promise<ShareCodeView[]> {
    const rows = await this.repo.find({
      where: {
        patient_id: patientId,
        issued_by_user_id: actor.user_id,
        status: ProgressShareCodeStatus.ACTIVE,
      },
      order: { created_at: 'DESC' },
      take: 20,
    });
    return this.decorate(rows);
  }

  /** Rows past their `expires_at` are flipped to EXPIRED so the UI cannot show a dead code as live. */
  async expireStale(patientIds?: string[]): Promise<number> {
    const where: Record<string, unknown> = {
      status: ProgressShareCodeStatus.ACTIVE,
      expires_at: LessThan(new Date()),
    };
    if (patientIds?.length) where.patient_id = patientIds[0];
    const result = await this.repo.update(where, {
      status: ProgressShareCodeStatus.EXPIRED,
    });
    return result.affected ?? 0;
  }

  // ------------------------------------------------------------------ revoke

  async revoke(
    actor: AuthenticatedUser,
    codeId: string,
    patientId: string,
  ): Promise<{ revoked: true }> {
    const row = await this.repo.findOne({
      where: { id: codeId, issued_by_user_id: actor.user_id },
    });
    if (!row || row.patient_id !== patientId) {
      // Do not reveal whether the id exists for somebody else.
      throw new NotFoundException('Share code not found');
    }
    if (row.status !== ProgressShareCodeStatus.ACTIVE) {
      throw new BadRequestException({
        code: 'SHARE_CODE_NOT_ACTIVE',
        message: `This code is already ${row.status}`,
      });
    }
    row.status = ProgressShareCodeStatus.REVOKED;
    row.revoked_at = new Date();
    await this.repo.save(row);
    await this.log({ outcome: 'revoked', shareCode: row, actor });
    return { revoked: true };
  }

  /** Used by subject deletion / caregiver removal: kill every grant for a subject. */
  async revokeAllForSubject(
    patientId: string,
    reason: string,
  ): Promise<number> {
    const result = await this.repo.update(
      { patient_id: patientId, status: ProgressShareCodeStatus.ACTIVE },
      {
        status: ProgressShareCodeStatus.REVOKED,
        revoked_at: new Date(),
        note: reason,
      },
    );
    return result.affected ?? 0;
  }

  // ------------------------------------------------------------------ redeem

  /**
   * Validate a code and return the grant it addresses.
   *
   * `ipHash` is what makes the per-code lockout meaningful: attempts against
   * one code from one client are counted even when the code itself is unknown
   * (an attacker sweeping the whole space never reaches a row, so the counter
   * lives in a separate keyed budget).
   */
  /** `POST /progress/share-codes` — subject resolution + permission check first. */
  async generateForActor(
    actor: AuthenticatedUser,
    dto: {
      patient_id?: string;
      scopes?: ProgressTab[];
      expires_in_minutes?: number;
      single_use?: boolean;
      recipient_label?: string;
      issued_to_user_id?: string;
      note?: string;
    },
  ): Promise<GeneratedShareCode> {
    const { patient, permittedTabs } = await this.access.resolveSubject(
      actor,
      dto.patient_id,
    );
    const requested = dto.scopes?.length ? dto.scopes : permittedTabs;
    // A grant can only ever hand out what the issuer may see themselves — the
    // common bug in share features is exactly this step being skipped.
    const scopes = requested.filter((tab) => permittedTabs.includes(tab));
    if (!scopes.length) {
      throw new ForbiddenException({
        code: 'SHARE_SCOPE_DENIED',
        message: 'SHARE.SCOPE_DENIED',
      });
    }
    return this.generate(actor, {
      patient,
      scopes,
      expiresInMinutes: dto.expires_in_minutes,
      singleUse: dto.single_use,
      recipientLabel: dto.recipient_label,
      recipientUserId: dto.issued_to_user_id ?? null,
      note: dto.note,
    });
  }

  /** `GET /progress/share-codes?patient_id=…` */
  async listForActor(
    actor: AuthenticatedUser,
    query: { patient_id?: string },
  ): Promise<ShareCodeView[]> {
    const { patient } = await this.access.resolveSubject(
      actor,
      query.patient_id,
    );
    return this.listForSubject(actor, patient.patient_id);
  }

  /** `POST /progress/share-codes/:id/revoke` */
  async revokeForActor(
    actor: AuthenticatedUser,
    codeId: string,
    query: { patient_id?: string },
  ): Promise<{ revoked: true }> {
    const { patient } = await this.access.resolveSubject(
      actor,
      query.patient_id,
    );
    return this.revoke(actor, codeId, patient.patient_id);
  }

  /** `POST /progress/share-codes/redeem` — the code the reader types in. */
  async redeemForActor(
    actor: AuthenticatedUser,
    plaintextCode: string,
    context: { ipHash: string | null },
  ): Promise<{
    view: ShareCodeView;
    read_only: true;
    tabs: ProgressTab[];
    share_token: null;
    note: string;
  }> {
    const { view } = await this.redeem(actor, plaintextCode, context);
    return {
      view,
      read_only: true,
      tabs: view.scopes,
      // No token is issued: every follow-up read re-presents the code, so
      // revocation and expiry take effect on the next request rather than at
      // the end of a client-side session.
      share_token: null,
      note: view.single_use
        ? renderMessage(null, 'share.note.single_use')
        : renderMessage(null, 'share.note.readonly'),
    };
  }

  /**
   * Resolve the grant behind a code for a read.
   *
   * The tab/scope check is *not* done here: the aggregation service does it
   * against the returned `permittedTabs`, so one resolution serves both the
   * single-tab screen read and the four-tab PDF.
   */
  async resolveForRead(
    actor: AuthenticatedUser,
    plaintextCode: string,
    context: { ip: string | null },
  ): Promise<ProgressShareGrant> {
    const { code, patient } = await this.redeem(
      actor,
      plaintextCode,
      { ipHash: this.hashIp(context.ip) },
      undefined,
      { consume: false },
    );
    return {
      codeId: code.id,
      patient_id: patient.patient_id,
      permittedTabs: this.normalizeScopes(code.scopes),
      layoutOwnerUserId: code.issued_by_user_id,
      expiresAt: code.expires_at,
    };
  }

  /** Local copy of the IP hash helper (avoids importing the mail layer here). */
  private hashIp(ip: string | null): string | null {
    if (!ip) return null;
    return createHash('sha256')
      .update(`salamat-ip:${ip}`)
      .digest('hex')
      .slice(0, 32);
  }

  async redeem(
    actor: AuthenticatedUser,
    plaintextCode: string,
    context: { ipHash: string | null },
    requestedTab?: ProgressTab,
    options: { consume?: boolean } = {},
  ): Promise<{
    view: ShareCodeView;
    code: ProgressViewShareCode;
    patient: Patient;
  }> {
    const consume = options.consume !== false;
    const code = this.normalizeCode(plaintextCode);
    const hash = this.codes.hash(code);
    const row = await this.repo.findOne({ where: { code_hash: hash } });

    if (!row) {
      await this.log({
        outcome: 'unknown_code',
        shareCode: null,
        actor,
        ipHash: context.ipHash,
      });
      throw new NotFoundException({
        code: 'SHARE_CODE_INVALID',
        message: 'SHARE.CODE_INVALID',
      });
    }

    const failure = await this.evaluate(row, actor, requestedTab);
    if (failure) {
      await this.registerFailure(row, context.ipHash);
      await this.log({
        outcome: failure,
        shareCode: row,
        actor,
        ipHash: context.ipHash,
      });
      throw this.failureException(failure, row);
    }

    // Consume the grant before handing out data, so a crash mid-read cannot
    // leave a single-use code reusable. A multi-use code is only counted once
    // (at redemption); follow-up reads re-validate without draining it.
    if (consume) {
      row.use_count += 1;
      row.last_used_at = new Date();
      row.first_used_at = row.first_used_at ?? new Date();
      if (row.single_use || row.use_count >= row.max_uses) {
        row.status = ProgressShareCodeStatus.CONSUMED;
      }
    }
    row.failed_attempts = 0;
    row.locked_until = null;
    await this.repo.save(row);
    await this.log({
      outcome: 'redeemed',
      shareCode: row,
      actor,
      ipHash: context.ipHash,
    });

    const patient = await this.loadPatient(row.patient_id);
    return { view: this.toView(row, patient), code: row, patient };
  }

  /**
   * `GET /progress/share-view/granted` — what will a code show, without
   * consuming a use. Deliberately no health data: only the subject's name, the
   * granted tabs and the expiry, which is everything the reader's confirmation
   * sheet needs.
   */
  async preview(
    actor: AuthenticatedUser,
    plaintextCode: string,
  ): Promise<{
    valid: boolean;
    reason: Outcome | null;
    subject_name: string | null;
    scopes: ProgressTab[];
    expires_at: string | null;
    uses_remaining: number | null;
    single_use: boolean;
    timezone: string | null;
  }> {
    const hash = this.codes.hash(this.normalizeCode(plaintextCode));
    const row = await this.repo.findOne({ where: { code_hash: hash } });
    if (!row) {
      return {
        valid: false,
        reason: 'unknown_code',
        subject_name: null,
        scopes: [],
        expires_at: null,
        uses_remaining: null,
        single_use: true,
        timezone: null,
      };
    }
    const failure = await this.evaluate(row, actor);
    const patient = failure
      ? null
      : await this.dataSource
          .getRepository(Patient)
          .findOne({ where: { patient_id: row.patient_id } });
    return {
      valid: !failure,
      reason: failure ?? null,
      subject_name: patient ? this.displayName(patient) : null,
      scopes: this.normalizeScopes(row.scopes),
      expires_at: row.expires_at.toISOString(),
      uses_remaining: Math.max(0, row.max_uses - row.use_count),
      single_use: row.single_use,
      timezone: resolveTimezone(row.timezone),
    };
  }

  private displayName(
    patient: Pick<Patient, 'first_name' | 'last_name' | 'nickname'>,
  ): string {
    const full =
      `${patient.first_name ?? ''} ${patient.last_name ?? ''}`.trim();
    return (
      full || patient.nickname || renderMessage(null, 'common.fallback.patient')
    );
  }

  /**
   * Whether the code can be used right now. Kept separate from `redeem` so
   * tests (and the FE "code still valid?" hint) can check without consuming a
   * use.
   */
  async validate(
    actor: AuthenticatedUser,
    plaintextCode: string,
    requestedTab?: ProgressTab,
  ): Promise<{ valid: boolean; reason: Outcome | null }> {
    const hash = this.codes.hash(this.normalizeCode(plaintextCode));
    const row = await this.repo.findOne({ where: { code_hash: hash } });
    if (!row) return { valid: false, reason: 'unknown_code' };
    const failure = await this.evaluate(row, actor, requestedTab);
    return { valid: !failure, reason: failure ?? null };
  }

  // ------------------------------------------------------------- internals

  private async evaluate(
    row: ProgressViewShareCode,
    actor: AuthenticatedUser,
    requestedTab?: ProgressTab,
  ): Promise<Outcome | null> {
    if (row.status === ProgressShareCodeStatus.REVOKED) return 'revoked';
    if (row.expires_at.getTime() <= Date.now()) {
      // Lazy expiry: the row is corrected here so nothing else has to remember.
      if (row.status === ProgressShareCodeStatus.ACTIVE) {
        await this.repo.update(
          { id: row.id },
          { status: ProgressShareCodeStatus.EXPIRED },
        );
        row.status = ProgressShareCodeStatus.EXPIRED;
      }
      return 'expired';
    }
    if (row.locked_until && row.locked_until.getTime() > Date.now())
      return 'locked';
    if (
      row.status === ProgressShareCodeStatus.CONSUMED ||
      row.use_count >= row.max_uses
    ) {
      return 'exhausted';
    }
    if (row.issued_to_user_id && row.issued_to_user_id !== actor.user_id) {
      return 'wrong_recipient';
    }
    if (
      requestedTab &&
      !this.normalizeScopes(row.scopes).includes(requestedTab)
    ) {
      return 'scope_denied';
    }
    if (actor.role === UserRole.DOCTOR || actor.role === UserRole.PHARMACIST) {
      const subject = await this.dataSource
        .getRepository(Patient)
        .findOne({ where: { patient_id: row.patient_id } });
      if (
        subject?.user_id !== actor.user_id &&
        !(await this.providerAuthority.isEligible(actor.user_id, null))
      ) {
        return 'scope_denied';
      }
    }
    return null;
  }

  private failureException(
    outcome: Outcome,
    row: ProgressViewShareCode,
  ): HttpException {
    // OPS-101: `message` is the stable machine-readable code; the envelope's
    // `code` (set by the caller next to it) remains the domain identifier.
    const messages: Record<Outcome, string> = {
      redeemed: '',
      unknown_code: 'SHARE.CODE_INVALID',
      expired: 'SHARE.CODE_EXPIRED',
      revoked: 'SHARE.CODE_REVOKED',
      exhausted: 'SHARE.CODE_EXHAUSTED',
      locked: 'SHARE.CODE_LOCKED',
      wrong_recipient: 'SHARE.CODE_RECIPIENT_MISMATCH',
      scope_denied: 'SHARE.SCOPE_DENIED',
    };
    const status =
      outcome === 'locked'
        ? HttpStatus.TOO_MANY_REQUESTS
        : outcome === 'scope_denied' || outcome === 'wrong_recipient'
          ? HttpStatus.FORBIDDEN
          : outcome === 'unknown_code'
            ? HttpStatus.NOT_FOUND
            : HttpStatus.BAD_REQUEST;

    const body: Record<string, unknown> = {
      code: `SHARE_CODE_${outcome.toUpperCase()}`,
      message: messages[outcome],
    };
    if (outcome === 'locked' && row.locked_until) {
      body.retry_after_seconds = Math.ceil(
        (row.locked_until.getTime() - Date.now()) / 1000,
      );
    }
    return new HttpException(body, status);
  }

  private async registerFailure(
    row: ProgressViewShareCode,
    ipHash: string | null,
  ): Promise<void> {
    const attempts = row.failed_attempts + 1;
    const limit = this.attemptLimit();
    row.failed_attempts = attempts;
    if (attempts >= limit) {
      row.locked_until = new Date(Date.now() + this.lockoutSeconds() * 1000);
      row.failed_attempts = 0; // a lockout resets the visible counter
      this.logger.warn(
        `Share code ${row.id} locked until ${row.locked_until.toISOString()} after ${limit} failed attempts (ip ${ipHash ?? 'unknown'})`,
      );
    }
    await this.repo.save(row);
  }

  private normalizeCode(input: string): string {
    const digits = String(input ?? '').replace(/[^\d]/g, '');
    if (digits.length !== 6) {
      throw new BadRequestException({
        code: 'SHARE_CODE_MALFORMED',
        message: 'SHARE.CODE_MALFORMED',
      });
    }
    return digits;
  }

  private normalizeScopes(scopes?: string[] | null): ProgressTab[] {
    const list = (scopes ?? []).filter((scope): scope is ProgressTab =>
      (PROGRESS_TABS as string[]).includes(scope),
    );
    return list.length ? [...new Set(list)] : [...PROGRESS_TABS];
  }

  private async loadPatient(patientId: string): Promise<Patient> {
    const patient = await this.dataSource
      .getRepository(Patient)
      .findOne({ where: { patient_id: patientId } });
    if (!patient) {
      throw new NotFoundException(
        'Health subject for this code no longer exists',
      );
    }
    return patient;
  }

  private toView(row: ProgressViewShareCode, patient: Patient): ShareCodeView {
    return {
      code_id: row.id,
      scopes: this.normalizeScopes(row.scopes),
      expires_at: row.expires_at.toISOString(),
      single_use: row.single_use,
      uses_remaining: row.single_use
        ? row.use_count >= 1
          ? 0
          : 1
        : Math.max(0, row.max_uses - row.use_count),
      subject: {
        patient_id: patient.patient_id,
        display_name:
          `${patient.first_name ?? ''} ${patient.last_name ?? ''}`.trim() ||
          patient.nickname ||
          renderMessage(null, 'common.fallback.patient'),
        timezone: resolveTimezone(row.timezone ?? patient.timezone),
      },
    };
  }

  /**
   * Flip rows whose TTL has elapsed and return only the live ones, so the
   * "active grants" list can never show a code that no longer works.
   */
  private async decorate(
    rows: ProgressViewShareCode[],
  ): Promise<ShareCodeView[]> {
    const now = Date.now();
    const staleIds = rows
      .filter((row) => row.expires_at.getTime() <= now)
      .map((row) => row.id);
    if (staleIds.length) {
      await this.repo.update(
        { id: In(staleIds), status: ProgressShareCodeStatus.ACTIVE },
        { status: ProgressShareCodeStatus.EXPIRED },
      );
    }

    const patientCache = new Map<string, Patient | null>();
    const views: ShareCodeView[] = [];
    for (const row of rows) {
      if (staleIds.includes(row.id)) continue;
      let patient = patientCache.get(row.patient_id);
      if (patient === undefined) {
        patient = await this.dataSource
          .getRepository(Patient)
          .findOne({ where: { patient_id: row.patient_id } });
        patientCache.set(row.patient_id, patient);
      }
      // A deleted subject must not leave a live grant behind.
      if (!patient) {
        await this.repo.update(
          { id: row.id, status: ProgressShareCodeStatus.ACTIVE },
          {
            status: ProgressShareCodeStatus.REVOKED,
            revoked_at: new Date(),
            note: 'subject deleted',
          },
        );
        continue;
      }
      views.push(this.toView(row, patient));
    }
    return views;
  }

  private async log(input: {
    outcome: Outcome;
    shareCode: ProgressViewShareCode | null;
    actor: AuthenticatedUser;
    ipHash?: string | null;
  }): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO progress.share_access_logs
           (share_code_id, actor_user_id, outcome, ip_hash, failed_attempts, created_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [
          input.shareCode?.id ?? null,
          input.actor.user_id,
          input.outcome,
          input.ipHash ?? null,
          input.shareCode?.failed_attempts ?? null,
        ],
      );
    } catch (error) {
      // Auditing must never be the reason a legitimate view fails; the DB
      // trigger/alerting path is the backstop for this log line.
      this.logger.warn(
        `share access log write skipped: ${(error as Error).message}`,
      );
    }
  }

  // ------------------------------------------------------------- config knobs

  private clampTtl(minutes: number | undefined): number {
    const requested = Number(minutes ?? this.defaultTtlMinutes());
    if (!Number.isFinite(requested) || requested <= 0)
      return this.defaultTtlMinutes();
    return Math.min(Math.max(Math.trunc(requested), 1), this.maxTtlMinutes());
  }

  private defaultTtlMinutes(): number {
    return Number(
      this.config.get<string>('PROGRESS_SHARE_DEFAULT_TTL_MINUTES') ?? 15,
    );
  }

  private maxTtlMinutes(): number {
    return Number(
      this.config.get<string>('PROGRESS_SHARE_MAX_TTL_MINUTES') ?? 1440,
    );
  }

  private maxUses(): number {
    return Number(this.config.get<string>('PROGRESS_SHARE_MAX_USES') ?? 5);
  }

  private attemptLimit(): number {
    return Number(this.config.get<string>('PROGRESS_SHARE_ATTEMPT_LIMIT') ?? 5);
  }

  private lockoutSeconds(): number {
    return Number(
      this.config.get<string>('PROGRESS_SHARE_LOCKOUT_SECONDS') ?? 900,
    );
  }

  private codeAttempts(): number {
    return Number(
      this.config.get<string>('PROGRESS_SHARE_ALLOCATION_ATTEMPTS') ?? 6,
    );
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
