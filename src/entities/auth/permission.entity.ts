import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * One canonical, named permission (OPS-011). `code` follows the locked
 * `domain.resource.action` vocabulary and is the string every guard, grant
 * and audit record refers to. A permission without an enforcement point must
 * not exist (no speculative catalog rows).
 */
@Entity({ schema: 'auth', name: 'permissions' })
export class Permission {
  @PrimaryGeneratedColumn('uuid', { name: 'permission_id' })
  permission_id: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
