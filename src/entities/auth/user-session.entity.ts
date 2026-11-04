import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user.entity';

@Entity({ schema: 'auth', name: 'user_sessions' })
export class UserSession {
  @Column({ type: 'text', nullable: true, name: 'device_info' })
  device_info: string | null;
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  session_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  /**
   * SHA-256 of the refresh token — never the token itself.
   *
   * A raw value here is a 30-day credential that survives a database dump and
   * cannot be rotated by the user; the digest is also a fixed 64 characters, so
   * a longer (future) token can no longer be silently truncated by the column.
   */
  @Column({ type: 'varchar', length: 64, name: 'refresh_token_hash' })
  refresh_token_hash: string;

  @Column({ type: 'varchar', length: 45, nullable: true, name: 'ip_address' })
  ip_address: string | null;

  @Column({ type: 'text', nullable: true, name: 'user_agent' })
  user_agent: string | null;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expires_at: Date;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
