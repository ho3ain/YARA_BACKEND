import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../entities/auth/user.entity';

export type ProfessionalRole = 'doctor' | 'pharmacist';
export type ResumeEntry = {
  title: string;
  organization: string;
  period: string;
  description: string;
};

/** Public presentation only. Canonical professional identity is never duplicated. */
@Entity({ schema: 'user_profiles', name: 'public_professionals' })
@Index('IX_public_professional_published', ['profile_id'], {
  where: 'published = true',
})
@Index('IX_public_professional_specialties', { synchronize: false })
@Check(
  'CHK_public_professional_publish_role',
  "published_role IS NULL OR published_role IN ('doctor', 'pharmacist')",
)
@Check(
  'CHK_public_professional_publish_consent',
  'NOT published OR published_role IS NOT NULL',
)
@Check('CHK_public_professional_revision', 'revision >= 0')
@Check(
  'CHK_public_professional_sections',
  "jsonb_typeof(experience) = 'array' AND jsonb_typeof(education) = 'array' AND jsonb_typeof(awards) = 'array'",
)
@Index('UQ_public_professional_owner', ['owner_user_id'], { unique: true })
export class PublicProfessional {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_public_professionals',
  })
  profile_id: string;
  @Column({ type: 'uuid' }) owner_user_id: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_public_professional_owner',
  })
  owner: User;
  @Column({ type: 'boolean', default: false }) published: boolean;
  @Column({ type: 'varchar', length: 20, nullable: true })
  published_role: ProfessionalRole | null;
  @Column({ type: 'int', default: 0 }) revision: number;
  @Column({ type: 'varchar', length: 160, default: '' }) headline: string;
  @Column({ type: 'text', default: '' }) about: string;
  @Column({ type: 'varchar', length: 100, default: '' }) city: string;
  @Column({ type: 'varchar', length: 500, default: '' })
  practice_address: string;
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" })
  specialties: string[];
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" })
  skills: string[];
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" })
  languages: string[];
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  experience: ResumeEntry[];
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  education: ResumeEntry[];
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  awards: ResumeEntry[];
  @Column({ type: 'boolean', default: false }) has_avatar: boolean;
  @Column({ type: 'boolean', default: false }) has_banner: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updated_at: Date;
}

/** Only decoded, metadata-stripped WebP bytes. Never a user-supplied URL or filename. */
@Entity({ schema: 'user_profiles', name: 'professional_media' })
@Check('CHK_professional_media_slot', "slot IN ('avatar', 'banner')")
@Check('CHK_professional_media_size', 'octet_length(data) <= 1048576')
export class ProfessionalMedia {
  @PrimaryColumn({
    type: 'uuid',
    primaryKeyConstraintName: 'PK_professional_media',
  })
  profile_id: string;
  @PrimaryColumn({
    type: 'varchar',
    length: 10,
    primaryKeyConstraintName: 'PK_professional_media',
  })
  slot: 'avatar' | 'banner';
  @Column({ type: 'bytea', select: false }) data: Buffer;
  @ManyToOne(() => PublicProfessional, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'profile_id',
    referencedColumnName: 'profile_id',
    foreignKeyConstraintName: 'FK_professional_media_profile',
  })
  profile: PublicProfessional;
}
