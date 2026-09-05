import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';

import { User } from '../../../entities/auth/user.entity';
import { DevicePrincipal } from '../entities/device-principal.entity';

/**
 * Installation identity (`X-Install-Principal` + `X-Install-Secret`).
 *
 * Both halves are needed and neither is a bearer of anything but this
 * installation's own counters:
 *   - the client generates a 256-bit secret at first launch and keeps it in the
 *     keystore; the server stores SHA-256(secret) only, so a stolen table
 *     cannot impersonate an install and an oracle-free comparison is used;
 *   - registration is idempotent per secret, so an app restart does not create
 *     a fresh quota for the same device (the counter resets only on a genuine
 *     reinstall, which is documented as the known limit).
 */
@Injectable()
export class DevicePrincipalService {
  private readonly logger = new Logger(DevicePrincipalService.name);

  constructor(
    @InjectRepository(DevicePrincipal)
    private readonly principals: Repository<DevicePrincipal>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  /** Creates or returns the principal for this installation. */
  async register(input: {
    secret: string;
    platform: string;
    appVersion?: string;
    ip?: string | null;
  }): Promise<{ principal_id: string; created: boolean }> {
    const secretHash = this.hash(input.secret);
    if (!/^[0-9a-f]{64}$/.test(secretHash)) {
      throw new BadRequestException({ code: 'MALFORMED_INSTALL_SECRET' });
    }

    const existing = await this.principals.findOne({
      where: { secret_hash: secretHash },
    });
    if (existing) {
      existing.last_seen_at = new Date();
      existing.platform = input.platform;
      existing.app_version = input.appVersion ?? existing.app_version;
      await this.principals.save(existing);
      return { principal_id: existing.principal_id, created: false };
    }

    const created = await this.principals.save(
      this.principals.create({
        secret_hash: secretHash,
        platform: input.platform,
        app_version: input.appVersion ?? null,
        last_seen_at: new Date(),
        ip: input.ip ?? null,
      }),
    );

    return { principal_id: created.principal_id, created: true };
  }

  /** Resolves the caller from the two install headers. */
  async resolve(secret: string | undefined, principalId: string | undefined): Promise<DevicePrincipal | null> {
    if (!secret || !principalId) return null;

    const row = await this.principals.findOne({ where: { principal_id: principalId } });
    if (!row) return null;

    if (!this.matches(this.hash(secret), row.secret_hash)) {
      this.logger.warn(`install secret mismatch for principal ${principalId}`);
      throw new UnauthorizedException({ code: 'BAD_INSTALL_SECRET' });
    }

    row.last_seen_at = new Date();
    await this.principals.save(row);
    return row;
  }

  /**
   * Moves an installation's history under a freshly created account, so data
   * and quota follow the person instead of being dropped on registration.
   * Called with the install headers on `POST /auth/register/patient`.
   */
  async linkToUser(principalId: string, userId: string): Promise<boolean> {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) return false;

    const row = await this.principals.findOne({ where: { principal_id: principalId } });
    if (!row) return false;

    if (row.linked_user_id && row.linked_user_id !== userId) {
      // Already merged into another account: refuse instead of stealing the
      // other account's export history.
      this.logger.warn(`principal ${principalId} already linked to another user`);
      return false;
    }

    row.linked_user_id = userId;
    row.linked_at = new Date();
    await this.principals.save(row);

    await this.principals.manager.query(
      `UPDATE auth.data_export_jobs SET user_id = $1
        WHERE principal_id = $2 AND user_id IS NULL`,
      [userId, principalId],
    );

    return true;
  }

  async get(principalId: string): Promise<DevicePrincipal | null> {
    return this.principals.findOne({ where: { principal_id: principalId } });
  }

  /** A client secret is 32 random bytes; this is the shape we accept. */
  static generateSecret(): string {
    return randomBytes(32).toString('hex');
  }

  private hash(secret: string): string {
    return createHash('sha256').update((secret ?? '').trim()).digest('hex');
  }

  private matches(computed: string, stored: string): boolean {
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(stored, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
