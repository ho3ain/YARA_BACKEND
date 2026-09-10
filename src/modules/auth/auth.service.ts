import {
  Injectable,
  UnauthorizedException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';

import { UserSession } from '../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { User } from '../../entities/auth/user.entity';
import { UserRole, normalizeUserRole } from './enums/user-role.enum';
import type { JwtAuthPayload } from './interfaces/authenticated-user.interface';

@Injectable()
export class AuthService {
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

    // Determine OTP code
    const isDevBypass = process.env.AUTH_DEV_BYPASS === 'true';
    const code = isDevBypass
      ? '123456'
      : Math.floor(100000 + Math.random() * 900000).toString();

    // Limit OTP requests for user (Rate limiting logic could be added here)
    const existingTokens = await this.verificationTokens.find({
      where: { user_id: user.user_id, purpose: 'OTP' },
    });
    
    if (existingTokens.length > 5) {
      // Clean up old ones to avoid table bloat
      await this.verificationTokens.delete({ user_id: user.user_id, purpose: 'OTP' });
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

    // TODO: Send SMS via Provider (e.g. KavehNegar, Twilio)
    console.log(`[AUTH] Sent OTP ${code} to ${phone}`);

    return { message: 'OTP sent successfully' };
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
    await this.verificationTokens.delete({ user_id: user.user_id, purpose: 'OTP' });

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
      throw new UnauthorizedException('Email or phone number already in use');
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
    const existing = await this.users.findOne({
      where: [{ email: data.email }, { phone_number: data.phone_number }],
    });

    if (existing) {
      throw new UnauthorizedException('Email or phone number already in use');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(data.password + salt, 12);

    const user = this.users.create({
      email: data.email,
      phone_number: data.phone_number,
      password_hash,
      salt,
      role: UserRole.PHARMACIST,
    });

    await this.users.save(user);

    return { message: 'Pharmacist account created successfully.' };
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
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.password_hash || !user.salt) {
      throw new InternalServerErrorException('User hash or salt missing');
    }

    const isValid = await this.verifyPassword(user, password);

    if (!isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // OPS-010: a suspended staff account verifies its password (so only the
    // credential holder learns the state) and is then refused. The check is
    // deliberately after verification to avoid exposing suspension status to
    // credential-guessing callers.
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is suspended');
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
  }> {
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

    const refresh_token = this.jwt.sign(payload, {
      secret: refreshSecret,
      expiresIn: '30d',
    });

    const session = this.sessions.create({
      user_id: user.user_id,
      refresh_token,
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
  }> {
    const session = await this.sessions.findOne({
      where: { refresh_token },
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
      await this.sessions.delete({ refresh_token });
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const user = await this.users.findOne({
      where: { user_id: decoded.sub },
    });

    if (!user) {
      await this.sessions.delete({ refresh_token });
      throw new UnauthorizedException('Invalid refresh token (user not found)');
    }

    await this.sessions.delete({ refresh_token });

    const new_refresh_token = this.jwt.sign(
      { sub: user.user_id, role: this.getCanonicalRole(user.role) },
      { secret: refreshSecret, expiresIn: '30d' },
    );

    await this.sessions.save(
      this.sessions.create({
        user_id: user.user_id,
        refresh_token: new_refresh_token,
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
    };
  }

  async logout(refresh_token: string): Promise<{ message: string }> {
    const result = await this.sessions.delete({ refresh_token });

    if (result.affected === 0) {
      throw new UnauthorizedException(
        'Refresh token not found or already logged out',
      );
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
