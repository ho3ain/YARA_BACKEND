import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { Permission } from './permission.entity';
import { UserRole } from '../../modules/auth/enums/user-role.enum';

/**
 * A grant: `role` holds `permission` (OPS-011). The composite PK makes a
 * duplicate grant impossible at the database level; revoking the row cuts
 * access on the very next request (the permission guard resolves grants
 * per request — no token or cache carries them).
 */
@Entity({ schema: 'auth', name: 'role_permissions' })
@Index('IX_role_permissions_permission', ['permission_id'])
export class RolePermission {
  @PrimaryColumn({ type: 'varchar', length: 50 })
  role: UserRole;

  @PrimaryColumn({ type: 'uuid', name: 'permission_id' })
  permission_id: string;

  @ManyToOne(() => Permission, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'permission_id' })
  permission: Permission;

  @CreateDateColumn({ type: 'timestamptz', name: 'granted_at' })
  granted_at: Date;
}
