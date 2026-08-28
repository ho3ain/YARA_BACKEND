import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { UserRole } from '../../modules/auth/enums/user-role.enum';

@Entity({ schema: 'auth', name: 'users' })
export class User {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  user_id: string;

  @Column({ type: 'varchar', length: 255, unique: true, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 20, unique: true })
  phone_number: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  password_hash: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  salt: string | null;

  @Column({ type: 'varchar', length: 50, default: UserRole.PATIENT })
  role: UserRole;

  @Column({ type: 'varchar', length: 50, default: 'active' })
  status: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_login' })
  last_login: Date | null;

  @Column({ type: 'boolean', default: false, name: 'onboarding_completed' })
  onboarding_completed: boolean;

  @Column({ type: 'timestamptz', nullable: true, name: 'terms_accepted_at' })
  terms_accepted_at: Date | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'terms_version',
  })
  terms_version: string | null;

  @Column({
    type: 'varchar',
    length: 10,
    nullable: true,
    name: 'preferred_language',
  })
  preferred_language: string | null;
}
