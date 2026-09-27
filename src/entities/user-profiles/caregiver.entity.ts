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

@Entity({ schema: 'user_profiles', name: 'caregivers' })
@Index(['user_id'], { unique: true })
export class Caregiver {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  caregiver_id: string;

  @Column({ type: 'uuid', unique: true, name: 'user_id' })
  user_id: string;

  @Column({ type: 'varchar', length: 100, name: 'first_name' })
  first_name: string;

  @Column({ type: 'varchar', length: 100, name: 'last_name' })
  last_name: string;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'relationship_to_patient',
  })
  relationship_to_patient: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'profile_picture_url',
  })
  profile_picture_url: string | null;

  /**
   * B8 — caregiver avatar, the SAME persisted color+icon contract as the
   * patient profile (P6 §9): nullable (null = no avatar, render initials),
   * allowlisted icon ids, strict #RRGGBB color. Validated at the DTO layer;
   * these columns never accept free text.
   */
  @Column({ type: 'varchar', length: 7, nullable: true, name: 'avatar_color' })
  avatar_color: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'avatar_icon' })
  avatar_icon: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
