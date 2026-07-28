import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ schema: 'user_profiles', name: 'caregiver_invites' })
export class CaregiverInvite {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  patient_id: string;

  @Column()
  email: string;

  @Column({ unique: true })
  token: string;

  @Column({ default: 'pending' })
  status: string;

  @Column('text', { array: true, nullable: true })
  permissions: string[];

  @Column()
  expires_at: Date;

  @Column({ nullable: true })
  accepted_at: Date;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
  invite_id: string;
}
