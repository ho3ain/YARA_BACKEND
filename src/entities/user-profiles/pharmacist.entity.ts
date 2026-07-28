import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';

import { User } from '../auth/user.entity';
import { Pharmacy } from '../pharmacy/pharmacy.entity';

@Entity({ schema: 'user_profiles', name: 'pharmacists' })
@Index(['user_id'], { unique: true })
@Index(['pharmacy_id'])
export class Pharmacist {
  @PrimaryGeneratedColumn('uuid', {
    name: 'pharmacist_id',
  })
  pharmacist_id: string;

  @Column({ type: 'uuid', unique: true })
  user_id: string;

  @Column({ type: 'uuid', nullable: true })
  pharmacy_id: string | null;

  @Column({ type: 'varchar', length: 100 })
  first_name: string;

  @Column({ type: 'varchar', length: 100 })
  last_name: string;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  license_number: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  profile_picture_url: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => User, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => Pharmacy, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy | null;
}
