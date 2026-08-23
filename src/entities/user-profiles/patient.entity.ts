import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { PatientStatus } from '../../modules/userProfile/enums/patient-status.enum';

@Entity({ schema: 'user_profiles', name: 'patients' })
@Index('UQ_patients_user_id', ['user_id'], {
  unique: true,
  where: '"user_id" IS NOT NULL',
})
export class Patient {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  patient_id: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  user_id: string | null;

  @Column({ type: 'varchar', length: 100, name: 'first_name' })
  first_name: string;

  @Column({ type: 'varchar', length: 100, name: 'last_name' })
  last_name: string;

  @Column({ type: 'date', nullable: true, name: 'date_of_birth' })
  date_of_birth: Date | null;

  @Column({ type: 'varchar', length: 50, nullable: true, name: 'gender' })
  gender: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'profile_picture_url',
  })
  profile_picture_url: string | null;

  @Column({
    type: 'varchar',
    length: 10,
    default: 'fa',
    name: 'preferred_language',
  })
  preferred_language: string;

  @Column({ type: 'varchar', length: 100, default: 'Asia/Tehran' })
  timezone: string;

  @Column({
    type: 'enum',
    enum: PatientStatus,
    default: PatientStatus.ACTIVE,
  })
  status: PatientStatus;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user: User | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'nickname' })
  nickname: string | null;

  @Column({ type: 'varchar', length: 7, nullable: true, name: 'avatar_color' })
  avatar_color: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'avatar_icon' })
  avatar_icon: string | null;

  /**
   * @deprecated Self ownership is determined by the canonical `user_id`
   * relation. Kept temporarily for backward-compatible data migration.
   */
  @Column({ type: 'boolean', default: false, name: 'is_self' })
  is_self: boolean;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'onboarding_step',
  })
  onboarding_step: string | null;
}
