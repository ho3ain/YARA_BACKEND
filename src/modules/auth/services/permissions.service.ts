import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { RolePermission } from '../../../entities/auth/role-permission.entity';
import { User } from '../../../entities/auth/user.entity';

/**
 * OPS-011 — the resolver behind the permission gate.
 *
 * `loadForUser` is called per request by the PermissionGuard, so a grant or a
 * suspension takes effect on the very next request — no logout, no token
 * replay window. The resolver fails closed: an unknown user, an inactive
 * account or a role with no grants resolves to an empty permission set.
 *
 * Deliberately no cache: V1 authorization-correctness beats the extra query,
 * and the roadmap's own acceptance criterion is "grant removal = immediate
 * cutoff". If a cache is ever introduced it must be revocation-aware.
 */
@Injectable()
export class PermissionsService {
  constructor(
    @InjectRepository(RolePermission)
    private readonly rolePermissions: Repository<RolePermission>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  /** Current permission codes for the user — resolved live, fail closed. */
  async loadForUser(userId: string): Promise<string[]> {
    const user = await this.users.findOne({
      where: { user_id: userId },
      select: ['user_id', 'role', 'status'],
    });

    if (!user || user.status !== 'active' || !user.role) {
      return [];
    }

    const rows = await this.rolePermissions.find({
      where: { role: user.role },
      relations: { permission: true },
    });

    return rows
      .map((row) => row.permission?.code)
      .filter((code): code is string => typeof code === 'string');
  }

  /** Whether every one of `required` is currently granted. */
  async hasPermissions(userId: string, required: string[]): Promise<boolean> {
    const granted = await this.loadForUser(userId);
    return required.every((code) => granted.includes(code));
  }

  /** Codes for a set of roles — used by admin tooling and tests. */
  async codesForRoles(roles: string[]): Promise<string[]> {
    if (!roles.length) return [];
    const rows = await this.rolePermissions.find({
      where: { role: In(roles) },
      relations: { permission: true },
    });
    return rows
      .map((row) => row.permission?.code)
      .filter((code): code is string => typeof code === 'string');
  }
}
