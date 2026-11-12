import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';

import { UserSession } from '../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { User } from '../../entities/auth/user.entity';
import { UserRole, normalizeUserRole } from './enums/user-role.enum';
import type { JwtAuthPayload } from './interfaces/authenticated-user.interface';
import { passwordPolicyViolation } from './password-policy';

@Injectable()
export class AuthService {
  /**
   * RELEASE-VERIFICATION SEC-01/SEC-04.
   *
   * The single well-known OTP used by the development/QA bypass. It is a
   * named constant (not a magic literal scattered through the code) so the
   * production gate in `isDevOtpBypassEnabled()` is the only thing standing
   * between this value and a real session, and so the QA documentation can
   * reference it exactly.
   */
  static readonly DEV_FIXED_OTP = '123456';

  /**
   * Structured logger (nestjs-pino is wired globally via LoggingModule).
   * Replaces the previous `console.log` calls, which bypassed the project's
   * redaction and correlation-id pipeline.
   */
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,

    @InjectRepository(UserSession)
    private readonly sessions: Repository<UserSession>,

    @InjectRepository(UserVerificationToken)
    private readonly verificationTokens: Repository<UserVerificationToken>,

    private readonly jwt: JwtService,
  ) {}

  private getJwtSecret(
    name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET',
  ): string {
    const value = process.env[name];

    if (!value) {
      throw new InternalServerErrorException(
        `${name} is not defined in environment variables`,
      );
    }

    return value;
  }

  private getCanonicalRole(role: unknown): UserRole {
    const normalized = normalizeUserRole(role);
    if (!normalized) {
      throw new UnauthorizedException('Invalid user role');
    }
    return normalized;
  }

  private getSessionExpiration(): Date {
    return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  }

  /**
   * Sessions store only this digest. Lookups, rotation and logout therefore
   * never need the plaintext token to be readable — and a dumped table cannot
   * be replayed as a login.
   */
  private hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  }

  async getUserById(userId: string): Promise<User> {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    return user;
  }

  // ============================================
  // NEW AUTH FLOW: PHONE + OTP
  // ============================================

  async devLogin(ip: string, device: string) {
    const devPhone = process.env.AUTH_DEV_USER_PHONE || '+989999999999';

    let user = await this.users.findOne({ where: { phone_number: devPhone } });
    if (!user) {
      user = this.users.create({
        phone_number: devPhone,
        role: UserRole.PATIENT,
        onboarding_completed: false,
        status: 'active',
      });
      user = await this.users.save(user);
    }

    return this.login(user, ip, device);
  }

  /**
   * RELEASE-VERIFICATION SEC-01.
   *
   * The fixed development OTP is only ever produced OUTSIDE production AND
   * only when `AUTH_DEV_BYPASS` is explicitly `'true'` — the same two-part
   * gate `AuthController.devLogin` already applies, and the same intent the
   * OpenAPI contract documents for `/auth/dev-login` ("never authenticates in
   * a production deployment").
   *
   * Before this fix the OTP path checked only the flag, so a leaked or
   * copy-pasted `AUTH_DEV_BYPASS=true` in a production environment let ANY
   * phone number authenticate with the well-known code 123456 — a complete
   * authentication bypass that no client-side control could mitigate.
   */
  private isDevOtpBypassEnabled(): boolean {
    return (
      process.env.NODE_ENV !== 'production' &&
      process.env.AUTH_DEV_BYPASS === 'true'
    );
  }

  /**
   * LOCAL-DEV AID — opt-in console print of the generated OTP.
   *
   * With no SMS provider configured (the current state of this deployment),
   * a generated code is stored bcrypt-hashed and is deliberately NOT
   * recoverable — correct for security, but it makes local login flows
   * impossible to complete. Setting `AUTH_OTP_CONSOLE=true` on a developer
   * machine prints the code to the API server console so the flow can be
   * driven end-to-end.
   *
   * Double-gated, same pattern as `isDevOtpBypassEnabled()` (SEC-01):
   *   1. an explicit opt-in flag (`AUTH_OTP_CONSOLE === 'true'`), AND
   *   2. never in production — under NODE_ENV=production the flag is
   *      ignored entirely, so a leaked/typo'd flag in a prod env can
   *      never publish live credentials into the log pipeline.
   */
  private isOtpConsolePrintEnabled(): boolean {
    return (
      process.env.NODE_ENV !== 'production' &&
      process.env.AUTH_OTP_CONSOLE === 'true'
    );
  }

  /**
   * RELEASE-VERIFICATION SEC-03.
   *
   * A one-time authentication code is a secret. `Math.random()` is not a
   * CSPRNG — its output is recoverable from a small number of observations,
   * which would let an attacker predict pending OTPs. `crypto.randomInt`
   * draws from the platform CSPRNG and is uniform over the whole 6-digit
   * space (zero-padded, so the client's "6 digits" contract is preserved).
   */
  private generateOtpCode(): string {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  /**
   * RELEASE-VERIFICATION SEC-02.
   *
   * Partially masks a phone number for logs ("+98912***4567"). Neither the
   * OTP nor the full MSISDN may reach application logs: the code is a live
   * credential and the number is PII.
   *
   * Sole deliberate exception: the double-gated AUTH_OTP_CONSOLE dev aid
   * (see `isOtpConsolePrintEnabled`) may print the CODE — never the full
   * number — on a non-production machine that explicitly opted in.
   */
  private redactPhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length <= 4) return '***';
    return `${phone.slice(0, Math.min(6, phone.length))}***${digits.slice(-4)}`;
  }

  async requestOtp(phone: string): Promise<{ message: string }> {
    let user = await this.users.findOne({ where: { phone_number: phone } });

    if (!user) {
      user = this.users.create({
        phone_number: phone,
        role: UserRole.PATIENT,
        onboarding_completed: false,
        status: 'active',
      });
      user = await this.users.save(user);
    }

    // Determine OTP code. SEC-01: the fixed dev code can never be produced
    // under NODE_ENV=production, regardless of AUTH_DEV_BYPASS.
    const isDevBypass = this.isDevOtpBypassEnabled();
    const code = isDevBypass
      ? AuthService.DEV_FIXED_OTP
      : this.generateOtpCode();

    // Limit OTP requests for user (Rate limiting logic could be added here)
    const existingTokens = await this.verificationTokens.find({
      where: { user_id: user.user_id, purpose: 'OTP' },
    });

    if (existingTokens.length > 5) {
      // Clean up old ones to avoid table bloat
      await this.verificationTokens.delete({
        user_id: user.user_id,
        purpose: 'OTP',
      });
    }

    const hashedCode = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    const tokenRecord = this.verificationTokens.create({
      user_id: user.user_id,
      token: hashedCode,
      purpose: 'OTP',
      expires_at: expiresAt,
    });

    await this.verificationTokens.save(tokenRecord);

    // RELEASE-VERIFICATION SEC-02: the OTP is a live credential and the phone
    // number is PII. The previous implementation logged both in plaintext
    // (`console.log("[AUTH] Sent OTP ${code} to ${phone}")`), which persisted
    // a usable authentication secret into every log aggregator, backup and
    // crash report. Only a masked phone and the delivery state are logged now.
    //
    // RELEASE-VERIFICATION TRUTH-01: there is NO SMS provider wired up — the
    // integration is still an unimplemented TODO. Claiming "OTP sent
    // successfully" while nothing was dispatched is a fake provider success:
    // the patient waits for an SMS that can never arrive and the platform
    // reports a delivery that did not happen. The response now states the
    // truthful delivery condition. In a development/QA environment the
    // deterministic bypass code (AuthService.DEV_FIXED_OTP) is the supported
    // way to complete the flow; see docs/release/TEMP-QA-ACCESS.md.
    const smsProviderConfigured = this.isSmsProviderConfigured();
    const otpConsolePrint = this.isOtpConsolePrintEnabled();

    this.logger.log(
      `OTP generated for ${this.redactPhone(phone)} (delivery=${
        smsProviderConfigured
          ? 'PROVIDER'
          : otpConsolePrint
            ? 'DEV_CONSOLE'
            : 'NOT_CONFIGURED'
      }, devBypass=${isDevBypass}, consolePrint=${otpConsolePrint})`,
    );

    if (!smsProviderConfigured && !otpConsolePrint) {
      // Fail loudly in any environment that expects real delivery, so a
      // misconfigured staging/production deploy is visible instead of
      // silently pretending to send SMS.
      this.logger.warn(
        'SMS provider is not configured — the OTP was generated and stored but NOT delivered to the handset.',
      );
    }

    // Deliberate, double-gated exception to the "OTP never reaches logs"
    // rule (see isOtpConsolePrintEnabled): explicit AUTH_OTP_CONSOLE=true
    // AND never in production. The phone stays masked even here. When the
    // flag is absent — the default everywhere — this block does not run,
    // and the SEC-02 guarantee ("no 6-digit run in any log") holds as before.
    if (otpConsolePrint) {
      this.logger.log(
        `[DEV-OTP] code for ${this.redactPhone(phone)}: ${code} — valid for 5 minutes. (AUTH_OTP_CONSOLE is ON: local dev only, unset it when done.)`,
      );
    }

    return {
      message: smsProviderConfigured
        ? 'OTP sent successfully'
        : otpConsolePrint
          ? 'OTP generated. No SMS provider is configured and delivery by SMS is off; the code was printed to the API server console (AUTH_OTP_CONSOLE=true).'
          : 'OTP generated. No SMS provider is configured on this server, so the code was NOT delivered by SMS.',
    };
  }

  /**
   * RELEASE-VERIFICATION TRUTH-01.
   *
   * Delivery truthfulness gate. No SMS transport is implemented yet (the
   * provider integration is an open TODO), so this returns false until real
   * provider credentials AND a sending adapter exist. It must never be flipped
   * to `true` without an actual dispatch call — that is the whole point of the
   * check: the API may only claim delivery when a provider contract justifies
   * the claim.
   */
  private isSmsProviderConfigured(): boolean {
    return Boolean(
      process.env.SMS_PROVIDER &&
      process.env.SMS_PROVIDER !== 'none' &&
      process.env.SMS_API_KEY,
    );
  }

  async verifyOtp(phone: string, code: string, ip: string, device: string) {
    const user = await this.users.findOne({ where: { phone_number: phone } });
    if (!user) {
      throw new UnauthorizedException('Invalid phone or code');
    }

    const tokenRecords = await this.verificationTokens.find({
      where: { user_id: user.user_id, purpose: 'OTP' },
      order: { created_at: 'DESC' },
      take: 5,
    });

    if (tokenRecords.length === 0) {
      throw new UnauthorizedException('No active OTP found');
    }

    let matchedToken: UserVerificationToken | null = null;
    for (const record of tokenRecords) {
      if (record.expires_at < new Date()) continue;

      const isMatch = await bcrypt.compare(code, record.token);
      if (isMatch) {
        matchedToken = record;
        break;
      }
    }

    if (!matchedToken) {
      throw new UnauthorizedException('Invalid or expired OTP code');
    }

    // OTP used, delete it to prevent reuse
    await this.verificationTokens.delete({
      user_id: user.user_id,
      purpose: 'OTP',
    });

    // Perform actual login
    return this.login(user, ip, device);
  }

  // ============================================
  // END NEW AUTH FLOW
  // ============================================

  /** @deprecated Use requestOtp and verifyOtp instead */
  async registerPatient(data: {
    email: string;
    phone_number: string;
    password: string;
    preferred_language?: string;
  }) {
    const existing = await this.users.findOne({
      where: [{ email: data.email }, { phone_number: data.phone_number }],
    });

    if (existing) {
      // One combined message on purpose: revealing WHICH of the two is taken
      // would be an account-existence oracle. Stable code for clients.
      throw new UnauthorizedException({
        message: 'Email or phone number already in use',
        error_code: 'AUTH.DUPLICATE_ACCOUNT',
      });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(data.password + salt, 12);

    const user = this.users.create({
      email: data.email,
      phone_number: data.phone_number,
      password_hash,
      salt,
      role: UserRole.PATIENT,
      preferred_language: data.preferred_language ?? null,
      onboarding_completed: false,
      terms_accepted_at: null,
      terms_version: null,
    });

    await this.users.save(user);

    return {
      userId: user.user_id,
      message: 'Patient account created successfully.',
    };
  }

  async registerPharmacist(data: {
    email: string;
    phone_number: string;
    password: string;
  }) {
    await this.registerProvider({ ...data, provider_type: 'pharmacist' });
    return { message: 'Pharmacist account created successfully.' };
  }

  /** PANEL-only canonical professional account registration. One auth.users
   * row and one attributed panel channel; no duplicate identity, no profile,
   * verification, permission or clinical authority is created here. */
  async registerProvider(data: {
    email: string;
    phone_number: string;
    password: string;
    provider_type: 'doctor' | 'pharmacist';
  }) {
    const existing = await this.users.findOne({
      where: [{ email: data.email }, { phone_number: data.phone_number }],
    });
    if (existing) {
      throw new UnauthorizedException({
        message: 'Email or phone number already in use',
        error_code: 'AUTH.DUPLICATE_ACCOUNT',
      });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(data.password + salt, 12);
    const created = await this.users.manager.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const user = users.create({
        email: data.email,
        phone_number: data.phone_number,
        password_hash,
        salt,
        role:
          data.provider_type === 'doctor'
            ? UserRole.DOCTOR
            : UserRole.PHARMACIST,
        onboarding_completed: false,
      });
      const saved = await users.save(user);
      await manager.query(
        "SELECT set_config('app.provider_registration','panel',true)",
      );
      await manager.query(
        'INSERT INTO auth.provider_registration_channels(user_id,provider_type,channel) VALUES($1,$2,$3)',
        [saved.user_id, data.provider_type, 'panel'],
      );
      return saved;
    });
    return {
      message: 'Professional account created successfully.',
      user_id: created.user_id,
      provider_type: data.provider_type,
    };
  }

  /**
   * The single place an account's password digest is checked.
   *
   * Registration stores `bcrypt(password + salt)`, so any comparison that forgets the
   * salt can never match a real account. That is not a hypothetical: the erasure
   * second factor used to call `bcrypt.compare(password, hash)` on its own and
   * therefore rejected every correct password, which in practice meant a user could not
   * delete their own data. Both paths now go through this method, so the rule has one
   * owner.
   */
  async verifyPassword(user: User, password: string): Promise<boolean> {
    if (!user.password_hash || !user.salt) return false;
    return bcrypt.compare(password + user.salt, user.password_hash);
  }

  async validateUser(email: string, password: string): Promise<User> {
    const user = await this.users.findOne({
      where: { email },
    });

    if (!user) {
      // Stable machine code for clients + the SAME generic message for unknown
      // account and wrong password: no account-existence oracle (anti
      // enumeration). AllExceptionsFilter surfaces `error_code` as the
      // envelope `code`.
      throw new UnauthorizedException({
        message: 'Invalid email or password',
        error_code: 'AUTH.INVALID_CREDENTIALS',
      });
    }

    if (!user.password_hash || !user.salt) {
      throw new InternalServerErrorException('User hash or salt missing');
    }

    const isValid = await this.verifyPassword(user, password);

    if (!isValid) {
      await this.recordFailedLogin(user);
      throw new UnauthorizedException({
        message: 'Invalid email or password',
        error_code: 'AUTH.INVALID_CREDENTIALS',
      });
    }

    await this.resetFailedLogin(user);

    // OPS-010: a suspended staff account verifies its password (so only the
    // credential holder learns the state) and is then refused. The check is
    // deliberately after verification to avoid exposing suspension status to
    // credential-guessing callers.
    if (user.status !== 'active') {
      throw new UnauthorizedException({
        message: 'Account is suspended',
        error_code: 'AUTH.ACCOUNT_SUSPENDED',
      });
    }

    return user;
  }

  async login(
    user: User,
    ip: string,
    device: string,
  ): Promise<{
    access_token: string;
    refresh_token: string;
    onboarding_completed: boolean;
    preferred_language: string | null;
    must_change_password: boolean;
    user: {
      user_id: string;
      email: string | null;
      role: UserRole;
      onboarding_completed: boolean;
      preferred_language: string | null;
      must_change_password: boolean;
    };
  }> {
    await this.touchLastLogin(user);
    const accessSecret = this.getJwtSecret('JWT_ACCESS_SECRET');
    const refreshSecret = this.getJwtSecret('JWT_REFRESH_SECRET');

    const payload = {
      sub: user.user_id,
      role: this.getCanonicalRole(user.role),
    };

    const access_token = this.jwt.sign(payload, {
      secret: accessSecret,
      expiresIn: '15m',
    });

    const refresh_token = this.jwt.sign(
      { ...payload, jti: crypto.randomUUID() },
      {
        secret: refreshSecret,
        expiresIn: '30d',
      },
    );

    const session = this.sessions.create({
      user_id: user.user_id,
      refresh_token_hash: this.hashRefreshToken(refresh_token),
      ip_address: ip,
      device_info: device,
      expires_at: this.getSessionExpiration(),
    });

    await this.sessions.save(session);

    return {
      access_token,
      refresh_token,
      onboarding_completed: user.onboarding_completed,
      preferred_language: user.preferred_language,
      must_change_password: user.must_change_password === true,
      // The mobile LoginResponse contract carries the authenticated user so
      // fresh OTP/dev-login can hydrate account + patient-profile state in
      // the same path as session restore. Without it, role/onboarding were
      // unknown after login and patient-scoped reads stayed permissive.
      user: {
        user_id: user.user_id,
        email: user.email ?? null,
        role: this.getCanonicalRole(user.role),
        onboarding_completed: user.onboarding_completed,
        preferred_language: user.preferred_language,
        must_change_password: user.must_change_password === true,
      },
    };
  }

  async refreshToken(
    refresh_token: string,
    ip: string,
    device: string,
  ): Promise<{
    access_token: string;
    refresh_token: string;
    onboarding_completed: boolean;
    preferred_language: string | null;
    must_change_password: boolean;
  }> {
    const tokenHash = this.hashRefreshToken(refresh_token);
    const session = await this.sessions.findOne({
      where: { refresh_token_hash: tokenHash },
    });

    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const refreshSecret = this.getJwtSecret('JWT_REFRESH_SECRET');
    const accessSecret = this.getJwtSecret('JWT_ACCESS_SECRET');

    let decoded: JwtAuthPayload;

    try {
      decoded = this.jwt.verify<JwtAuthPayload>(refresh_token, {
        secret: refreshSecret,
      });
    } catch {
      await this.sessions.delete({ refresh_token_hash: tokenHash });
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const user = await this.users.findOne({
      where: { user_id: decoded.sub },
    });

    if (!user) {
      await this.sessions.delete({ refresh_token_hash: tokenHash });
      throw new UnauthorizedException('Invalid refresh token (user not found)');
    }

    if (user.status !== 'active') {
      await this.sessions.delete({ user_id: user.user_id });
      throw new UnauthorizedException({
        message: 'Account is suspended',
        error_code: 'AUTH.ACCOUNT_SUSPENDED',
      });
    }

    if (this.passwordChangedAfter(user, decoded.iat)) {
      await this.sessions.delete({ user_id: user.user_id });
      throw new UnauthorizedException({
        message: 'Session is no longer valid',
        error_code: 'AUTH.SESSION_REVOKED',
      });
    }

    // Rotation: the presented token dies with this session row, so a leaked
    // copy cannot be reused after the legitimate client has refreshed.
    await this.sessions.delete({ session_id: session.session_id });

    const new_refresh_token = this.jwt.sign(
      {
        sub: user.user_id,
        role: this.getCanonicalRole(user.role),
        jti: crypto.randomUUID(),
      },
      { secret: refreshSecret, expiresIn: '30d' },
    );

    await this.sessions.save(
      this.sessions.create({
        user_id: user.user_id,
        refresh_token_hash: this.hashRefreshToken(new_refresh_token),
        ip_address: session.ip_address ?? ip,
        device_info: session.device_info ?? device,
        expires_at: this.getSessionExpiration(),
      }),
    );

    const access_token = this.jwt.sign(
      { sub: user.user_id, role: this.getCanonicalRole(user.role) },
      { secret: accessSecret, expiresIn: '15m' },
    );

    return {
      access_token,
      refresh_token: new_refresh_token,
      onboarding_completed: user.onboarding_completed,
      preferred_language: user.preferred_language,
      must_change_password: user.must_change_password === true,
    };
  }

  async logout(refresh_token?: string): Promise<{ message: string }> {
    // B-FIX: IDEMPOTENT revocation. Logout's goal state is "this token must
    // no longer grant access" — which already holds when the token is
    // missing, stale, or already revoked. Deleting nothing is SUCCESS here,
    // not an UnauthorizedException: a double-tapped logout or a retry after
    // a dropped response must never surface a 401/400 to the user.
    if (!refresh_token) {
      return { message: 'Already logged out' };
    }

    const result = await this.sessions.delete({
      refresh_token_hash: this.hashRefreshToken(refresh_token),
    });

    if (result.affected === 0) {
      return { message: 'Already logged out' };
    }

    return {
      message: 'Logged out successfully',
    };
  }

  async acceptTerms(
    userId: string,
    termsVersion: string,
  ): Promise<{ message: string }> {
    const user = await this.users.findOne({ where: { user_id: userId } });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    user.terms_accepted_at = new Date();
    user.terms_version = termsVersion;

    await this.users.save(user);

    return { message: 'Terms accepted successfully.' };
  }

  async updateOnboardingStatus(
    userId: string,
    completed: boolean,
  ): Promise<{ message: string }> {
    const user = await this.users.findOne({ where: { user_id: userId } });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    user.onboarding_completed = completed;

    await this.users.save(user);

    return { message: 'Onboarding status updated successfully.' };
  }

  /**
   * Replaces the digest. Callers own the transaction and the audit row.
   * Does not return the password or the hash.
   */
  async setPassword(
    user: User,
    password: string,
    manager?: EntityManager,
  ): Promise<void> {
    const violation = passwordPolicyViolation(password);
    if (violation) {
      throw new BadRequestException({
        message: violation,
        error_code: violation,
      });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    user.salt = salt;
    user.password_hash = await bcrypt.hash(password + salt, 12);
    user.password_changed_at = new Date();
    user.must_change_password = false;
    if ('failed_login_count' in user) user.failed_login_count = 0;
    const repo = manager ? manager.getRepository(User) : this.users;
    await repo.save(user);
  }

  private async recordFailedLogin(user: User): Promise<void> {
    const repo = this.users as Repository<User> & {
      increment?: (
        criteria: object,
        field: string,
        value: number,
      ) => Promise<unknown>;
    };
    if (typeof repo.increment !== 'function') return;
    try {
      await repo.increment({ user_id: user.user_id }, 'failed_login_count', 1);
    } catch {
      // A counter failure must not mask the 401 or rewrite the password hash.
    }
  }

  private async resetFailedLogin(user: User): Promise<void> {
    if ((user.failed_login_count ?? 0) <= 0) return;
    if (typeof this.users.update !== 'function') return;
    try {
      await this.users.update(
        { user_id: user.user_id },
        { failed_login_count: 0 },
      );
      user.failed_login_count = 0;
    } catch {
      // Observational. A successful password check still proceeds.
    }
  }

  private async touchLastLogin(user: User): Promise<void> {
    if (typeof this.users.save !== 'function') return;
    try {
      user.last_login = new Date();
      await this.users.save(user);
    } catch {
      // last_login is observational and must not fail a valid login.
    }
  }

  private passwordChangedAfter(user: User, iat: number | undefined): boolean {
    if (!user.password_changed_at) return false;
    const changed = new Date(user.password_changed_at).getTime();
    const issued = typeof iat === 'number' ? iat * 1000 : 0;
    return issued + 1000 < changed;
  }

  async updateUserLanguage(
    userId: string,
    language: string,
  ): Promise<{ message: string }> {
    const user = await this.users.findOne({ where: { user_id: userId } });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    user.preferred_language = language;

    await this.users.save(user);

    return { message: 'Preferred language updated successfully.' };
  }
}
